import mongoose from "mongoose";
import stripe from "../config/stripe.js";
import Product from "../models/productModel.js";
import Order from "../models/orderModel.js";

// ========================================
// CREATE STRIPE CHECKOUT SESSION
// ========================================
export const createCheckoutSession = async (req, res) => {
  let order = null;

  try {
    const { products: items, shippingAddress } = req.body;

    console.log("========== STRIPE CHECKOUT ==========");
    console.log("User:", req.user?._id);
    console.log("Products:", items);

    // Validate cart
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

    // Validate shipping address
    if (typeof shippingAddress !== "string" || !shippingAddress.trim()) {
      return res.status(400).json({
        success: false,
        message: "Shipping address is required",
      });
    }

    // Validate product IDs
    const productIds = items.map((item) => item.product);

    if (productIds.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    // Fetch products from MongoDB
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

    // Validate each cart item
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

      const size = String(item.size || "").trim();
      const variantSku = String(item.variantSku || "").trim();

      let selectedVariant = null;

      const variants = product.variants || [];
      const availableSizes = product.size || [];

      // Variant validation
      if (variants.length > 0) {
        if (!variantSku) {
          throw new Error(`Please select a variant for ${product.name}`);
        }

        selectedVariant = variants.find(
          (variant) => variant.sku === variantSku,
        );

        if (!selectedVariant) {
          throw new Error(`Invalid variant for ${product.name}`);
        }

        if (selectedVariant.stock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        const variantSize = selectedVariant.options?.find(
          (option) => option.name?.toLowerCase() === "size",
        )?.value;

        if (variantSize && size !== variantSize) {
          throw new Error(`Selected size does not match ${product.name}`);
        }
      } else {
        // Normal product validation
        if (product.stock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        if (
          availableSizes.length > 0 &&
          (!size || !availableSizes.includes(size))
        ) {
          throw new Error(`Invalid size for ${product.name}`);
        }
      }

      // Track required stock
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
      const itemTotal = Number(product.price) * quantity;

      if (!Number.isFinite(itemTotal) || itemTotal <= 0) {
        throw new Error(`Invalid price for ${product.name}`);
      }

      totalAmount += itemTotal;

      // Save order item
      orderProducts.push({
        product: product._id,
        quantity,
        size,
        variantSku,
      });

      // Stripe line item
      lineItems.push({
        price_data: {
          currency: "aed",
          product_data: {
            name: product.name,
            description:
              [
                size ? `Size: ${size}` : "",
                variantSku ? `SKU: ${variantSku}` : "",
              ]
                .filter(Boolean)
                .join(" | ") || undefined,
          },
          unit_amount: Math.round(Number(product.price) * 100),
        },
        quantity,
      });
    }

    // Check combined stock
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

        if (!variant || variant.stock < requirement.quantity) {
          throw new Error(`Not enough variant stock for ${product.name}`);
        }
      } else if (product.stock < requirement.quantity) {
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

    // ========================================
    // CREATE STRIPE CHECKOUT SESSION
    // ========================================

    const frontendURL = process.env.FRONTEND_URL || "http://localhost:5173";

    const session = await stripe.checkout.sessions.create({
      mode: "payment",

      // Do not specify payment_method_types here.
      // Stripe uses your Dashboard payment method settings.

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

      success_url: `${frontendURL}/checkout?payment=success&session_id={CHECKOUT_SESSION_ID}`,

      cancel_url: `${frontendURL}/checkout?payment=cancel`,

      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });

    // Save Stripe session ID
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
// STRIPE WEBHOOK
// ========================================
export const stripeWebhook = async (req, res) => {
  const signature = req.headers["stripe-signature"];

  let event;

  // Verify webhook signature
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

      // Verify session belongs to this order
      if (order.stripeSessionId !== session.id) {
        console.error("Stripe session does not match order");

        return res.status(200).json({
          received: true,
        });
      }

      // Prevent duplicate processing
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

        if (session.payment_intent) {
          await stripe.refunds.create({
            payment_intent: session.payment_intent,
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

      // Deduct product stock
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
        // Roll back previous stock updates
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

        // Refund customer
        if (session.payment_intent) {
          await stripe.refunds.create({
            payment_intent: session.payment_intent,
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

      // Mark order as paid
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
        {
          returnDocument: "after",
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
