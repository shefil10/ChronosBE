import mongoose from "mongoose";
import stripe from "../config/stripe.js";
import Product from "../models/productModel.js";
import Order from "../models/orderModel.js";

// ========================================
// VARIANT HELPERS
// ========================================

const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const normalizeOptions = (options = []) => {
  if (!Array.isArray(options)) return [];

  return options
    .filter((option) => option?.name && option?.value !== undefined)
    .map((option) => ({
      name: normalize(option.name),
      value: normalize(option.value),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

const optionsMatch = (selectedOptions, databaseOptions) => {
  const selected = normalizeOptions(selectedOptions);
  const actual = normalizeOptions(databaseOptions);

  if (!selected.length || selected.length !== actual.length) {
    return false;
  }

  return selected.every(
    (option, index) =>
      option.name === actual[index].name &&
      option.value === actual[index].value,
  );
};

const getVariantSize = (variant) =>
  variant?.options?.find((option) => normalize(option.name) === "size")
    ?.value || "";

const findSelectedVariant = (product, item) => {
  const variants = product.variants || [];

  if (!variants.length) return null;

  const variantSku = String(item.variantSku || "").trim();
  const variantOptions = item.variantOptions || [];

  if (variantSku) {
    const skuMatch = variants.find(
      (variant) => String(variant.sku || "").trim() === variantSku,
    );

    if (skuMatch) {
      if (
        Array.isArray(variantOptions) &&
        variantOptions.length > 0 &&
        !optionsMatch(variantOptions, skuMatch.options)
      ) {
        throw new Error(
          `Selected variant options do not match ${product.name}`,
        );
      }

      return skuMatch;
    }
  }

  if (Array.isArray(variantOptions) && variantOptions.length > 0) {
    return (
      variants.find((variant) =>
        optionsMatch(variantOptions, variant.options),
      ) || null
    );
  }

  return null;
};

// ========================================
// CREATE STRIPE CHECKOUT SESSION
// ========================================

export const createCheckoutSession = async (req, res) => {
  let order = null;

  try {
    const { products: items, shippingAddress } = req.body;

    console.log("========== STRIPE CHECKOUT ==========");
    console.log("User:", req.user?._id);
    console.log("Products:", JSON.stringify(items, null, 2));

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty",
      });
    }

    if (items.length > 50) {
      return res.status(400).json({
        success: false,
        message: "Too many products in your cart",
      });
    }

    if (typeof shippingAddress !== "string" || !shippingAddress.trim()) {
      return res.status(400).json({
        success: false,
        message: "Shipping address is required",
      });
    }

    const productIds = items.map((item) => item.product);

    if (productIds.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    const productsFromDB = await Product.find({
      _id: { $in: productIds },
      isPublished: true,
    });

    const uniqueProductIds = new Set(productIds.map(String));

    if (productsFromDB.length !== uniqueProductIds.size) {
      return res.status(400).json({
        success: false,
        message: "One or more products are unavailable",
      });
    }

    const orderProducts = [];
    const lineItems = [];
    const stockRequirements = new Map();

    let totalAmount = 0;

    // Validate every cart item
    for (const item of items) {
      const product = productsFromDB.find(
        (p) => p._id.toString() === String(item.product),
      );

      if (!product) {
        throw new Error("Product not found");
      }

      const quantity = Number(item.quantity);

      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new Error(`Invalid quantity for ${product.name}`);
      }

      const variants = product.variants || [];
      let selectedVariant = null;

      let variantSku = "";
      let size = String(item.size || "").trim();

      // Products with variants
      if (variants.length > 0) {
        selectedVariant = findSelectedVariant(product, item);

        if (!selectedVariant) {
          console.error("VARIANT NOT FOUND:", {
            product: product.name,
            receivedSku: item.variantSku,
            receivedOptions: item.variantOptions,
            availableVariants: variants.map((variant) => ({
              sku: variant.sku,
              options: variant.options,
            })),
          });

          throw new Error(
            `Please select a valid variant for ${product.name}. Remove it from your cart and select the options again.`,
          );
        }

        variantSku = String(selectedVariant.sku || "").trim();

        if (!variantSku) {
          throw new Error(`Variant SKU is missing for ${product.name}`);
        }

        const availableStock = Number(selectedVariant.stock);

        if (!Number.isFinite(availableStock) || availableStock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        const variantSize = String(getVariantSize(selectedVariant)).trim();

        if (variantSize) {
          if (size && normalize(size) !== normalize(variantSize)) {
            throw new Error(`Selected size does not match ${product.name}`);
          }

          size = variantSize;
        }
      } else {
        // Products without variants
        const availableStock = Number(product.stock || 0);

        if (availableStock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        const availableSizes = product.size || [];

        if (
          availableSizes.length > 0 &&
          (!size || !availableSizes.includes(size))
        ) {
          throw new Error(`Invalid size for ${product.name}`);
        }
      }

      // Track combined stock requirements
      const stockKey = selectedVariant
        ? `${product._id}_${variantSku}`
        : `${product._id}_default`;

      const existing = stockRequirements.get(stockKey);

      if (existing) {
        existing.quantity += quantity;
      } else {
        stockRequirements.set(stockKey, {
          productId: product._id,
          variantSku,
          quantity,
        });
      }

      // Calculate price from database
      const price = Number(product.price);
      const itemTotal = price * quantity;

      if (!Number.isFinite(itemTotal) || itemTotal <= 0) {
        throw new Error(`Invalid price for ${product.name}`);
      }

      totalAmount += itemTotal;

      orderProducts.push({
        product: product._id,
        quantity,
        size,
        variantSku,
      });

      const descriptionParts = [
        size ? `Size: ${size}` : "",
        variantSku ? `SKU: ${variantSku}` : "",
      ].filter(Boolean);

      lineItems.push({
        price_data: {
          currency: "aed",
          product_data: {
            name: product.name,
            description: descriptionParts.join(" | ") || undefined,
          },
          unit_amount: Math.round(price * 100),
        },
        quantity,
      });
    }

    // Validate combined stock requirements
    for (const requirement of stockRequirements.values()) {
      const product = productsFromDB.find(
        (p) => p._id.toString() === requirement.productId.toString(),
      );

      if (!product) {
        throw new Error("Product not found during stock validation");
      }

      if (requirement.variantSku) {
        const variant = product.variants.find(
          (v) => v.sku === requirement.variantSku,
        );

        if (!variant || Number(variant.stock) < requirement.quantity) {
          throw new Error(`Not enough variant stock for ${product.name}`);
        }
      } else if (Number(product.stock || 0) < requirement.quantity) {
        throw new Error(`Not enough stock for ${product.name}`);
      }
    }

    totalAmount = Number(totalAmount.toFixed(2));

    // Create pending order
    order = await Order.create({
      user: req.user._id,
      products: orderProducts,
      totalAmount,
      shippingAddress: shippingAddress.trim(),
      paymentMethod: "Stripe",
      paymentStatus: "Pending",
      status: "Pending",
    });

    const frontendURL = (
      process.env.FRONTEND_URL || "http://localhost:5173"
    ).replace(/\/+$/, "");

    // Create Stripe checkout session
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lineItems,

      client_reference_id: order._id.toString(),

      metadata: {
        orderId: order._id.toString(),
        userId: req.user._id.toString(),
      },

      payment_intent_data: {
        metadata: {
          orderId: order._id.toString(),
        },
      },

      success_url: `${frontendURL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,

      cancel_url: `${frontendURL}/checkout?payment=cancel`,

      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });

    order.stripeSessionId = session.id;
    await order.save();

    console.log("Stripe session created:", session.id);
    console.log("Order created:", order._id);

    return res.status(200).json({
      success: true,
      message: "Stripe checkout session created",
      url: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    console.error("STRIPE ERROR MESSAGE:", error.message);
    console.error("STRIPE ERROR TYPE:", error.type || error.name);
    console.error("STRIPE ERROR CODE:", error.code);

    // Delete pending order if session creation failed
    if (order?._id) {
      await Order.findByIdAndDelete(order._id).catch((deleteError) => {
        console.error("Pending order cleanup failed:", deleteError.message);
      });
    }

    const statusCode =
      error instanceof mongoose.Error.ValidationError
        ? 400
        : error.type?.startsWith("Stripe")
          ? 502
          : 400;

    return res.status(statusCode).json({
      success: false,
      message: error.message || "Payment session creation failed",
    });
  }
};

// ========================================
// VERIFY STRIPE PAYMENT AND RETURN RECEIPT
// ========================================

export const verifyCheckoutSession = async (req, res) => {
  try {
    const { sessionId } = req.params;

    if (!sessionId || !sessionId.startsWith("cs_")) {
      return res.status(400).json({
        success: false,
        message: "Invalid Stripe session ID",
      });
    }

    // Retrieve the session directly from Stripe
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["payment_intent"],
    });

    const orderId = session.metadata?.orderId;
    const userId = session.metadata?.userId;

    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order reference",
      });
    }

    // Confirm that the logged-in customer owns this session
    if (String(userId) !== String(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view this receipt",
      });
    }

    if (String(session.client_reference_id) !== String(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Payment reference does not match",
      });
    }

    const order = await Order.findOne({
      _id: orderId,
      user: req.user._id,
      stripeSessionId: session.id,
    }).populate("products.product", "name price");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Verify amount and currency
    const expectedAmount = Math.round(order.totalAmount * 100);

    if (session.currency !== "aed" || session.amount_total !== expectedAmount) {
      return res.status(400).json({
        success: false,
        message: "Payment details could not be verified",
      });
    }

    // Stripe has not confirmed payment yet
    if (session.payment_status !== "paid") {
      return res.status(200).json({
        success: true,
        paymentStatus: "Pending",
        message: "Waiting for Stripe payment confirmation",
      });
    }

    // Webhook is responsible for updating the order
    // and deducting stock.
    if (order.paymentStatus !== "Paid") {
      return res.status(200).json({
        success: true,
        paymentStatus: "Processing",
        message: "Payment received. Finalizing your order",
      });
    }

    const paymentReference =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id || "";

    // Return receipt only after webhook confirms payment
    return res.status(200).json({
      success: true,
      paymentStatus: "Paid",

      receipt: {
        orderId: order._id.toString(),
        orderDate: order.createdAt,
        paidAt: order.paidAt,
        paymentMethod: order.paymentMethod,
        paymentReference,
        currency: "AED",
        totalAmount: order.totalAmount,
        shippingAddress: order.shippingAddress,
        products: order.products,
      },
    });
  } catch (error) {
    console.error("PAYMENT VERIFICATION ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to verify payment. Please try again.",
    });
  }
};

// ========================================
// STRIPE WEBHOOK
// ========================================

export const stripeWebhook = async (req, res) => {
  const signature = req.headers["stripe-signature"];

  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    console.error("Webhook signature error:", error.message);

    return res.status(400).send(`Webhook Error: ${error.message}`);
  }

  try {
    // ========================================
    // PAYMENT COMPLETED
    // ========================================

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;

      if (session.payment_status !== "paid") {
        return res.status(200).json({
          received: true,
        });
      }

      const orderId = session.metadata?.orderId;
      const userId = session.metadata?.userId;

      if (!mongoose.isValidObjectId(orderId)) {
        console.error("Invalid order ID in Stripe metadata");

        return res.status(200).json({
          received: true,
        });
      }

      const order = await Order.findById(orderId);

      if (!order) {
        console.error("Order not found:", session.id);

        return res.status(200).json({
          received: true,
        });
      }

      // Verify session and customer ownership
      if (
        order.stripeSessionId !== session.id ||
        String(order.user) !== String(userId)
      ) {
        console.error("Stripe session or user does not match order");

        return res.status(200).json({
          received: true,
        });
      }

      // Prevent duplicate processing after successful payment
      if (order.paymentStatus === "Paid") {
        return res.status(200).json({
          received: true,
        });
      }

      // Verify amount and currency
      const expectedAmount = Math.round(order.totalAmount * 100);

      if (
        session.currency !== "aed" ||
        session.amount_total !== expectedAmount
      ) {
        console.error("Stripe amount or currency mismatch", {
          expectedAmount,
          actualAmount: session.amount_total,
          currency: session.currency,
        });

        const paymentIntentId =
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id;

        if (paymentIntentId) {
          await stripe.refunds.create({
            payment_intent: paymentIntentId,
          });
        }

        order.paymentStatus = "Failed";
        await order.save();

        return res.status(200).json({
          received: true,
        });
      }

      // Collect stock requirements
      const requirements = new Map();

      for (const item of order.products) {
        const key = item.variantSku
          ? `${item.product}_${item.variantSku}`
          : `${item.product}_default`;

        const existing = requirements.get(key);

        if (existing) {
          existing.quantity += item.quantity;
        } else {
          requirements.set(key, {
            productId: item.product,
            variantSku: item.variantSku,
            quantity: item.quantity,
          });
        }
      }

      const completedUpdates = [];

      // Deduct stock
      try {
        for (const requirement of requirements.values()) {
          let updatedProduct;

          if (requirement.variantSku) {
            updatedProduct = await Product.findOneAndUpdate(
              {
                _id: requirement.productId,
                variants: {
                  $elemMatch: {
                    sku: requirement.variantSku,
                    stock: {
                      $gte: requirement.quantity,
                    },
                  },
                },
              },
              {
                $inc: {
                  "variants.$.stock": -requirement.quantity,
                },
              },
              {
                returnDocument: "after",
              },
            );
          } else {
            updatedProduct = await Product.findOneAndUpdate(
              {
                _id: requirement.productId,
                stock: {
                  $gte: requirement.quantity,
                },
              },
              {
                $inc: {
                  stock: -requirement.quantity,
                },
              },
              {
                returnDocument: "after",
              },
            );
          }

          if (!updatedProduct) {
            throw new Error(
              `Insufficient stock for product ${requirement.productId}`,
            );
          }

          completedUpdates.push(requirement);
        }
      } catch (stockError) {
        // Roll back stock updates already completed
        for (const requirement of completedUpdates.reverse()) {
          if (requirement.variantSku) {
            await Product.updateOne(
              {
                _id: requirement.productId,
                "variants.sku": requirement.variantSku,
              },
              {
                $inc: {
                  "variants.$.stock": requirement.quantity,
                },
              },
            );
          } else {
            await Product.updateOne(
              {
                _id: requirement.productId,
              },
              {
                $inc: {
                  stock: requirement.quantity,
                },
              },
            );
          }
        }

        // Refund customer if stock cannot be fulfilled
        const paymentIntentId =
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id;

        if (paymentIntentId) {
          await stripe.refunds.create({
            payment_intent: paymentIntentId,
          });
        }

        order.paymentStatus = "Failed";
        await order.save();

        console.error(
          "Stock update failed; refund initiated:",
          stockError.message,
        );

        return res.status(200).json({
          received: true,
        });
      }

      // Mark order paid only after stock deduction succeeds
      order.paymentStatus = "Paid";
      order.status = "Processing";
      order.paidAt = new Date();

      await order.save();

      console.log("PAYMENT SUCCESSFUL:", order._id);
    }

    // ========================================
    // CHECKOUT SESSION EXPIRED
    // ========================================

    if (event.type === "checkout.session.expired") {
      const session = event.data.object;

      await Order.findOneAndUpdate(
        {
          stripeSessionId: session.id,
          paymentStatus: "Pending",
        },
        {
          paymentStatus: "Failed",
        },
      );

      console.log("Stripe checkout session expired:", session.id);
    }

    return res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error("Stripe Webhook Processing Error:", error);

    return res.status(500).json({
      received: false,
      message: "Webhook processing failed",
    });
  }
};
