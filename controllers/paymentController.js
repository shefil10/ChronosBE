import mongoose from "mongoose";
import stripe from "../config/stripe.js";
import Product from "../models/productModel.js";
import Order from "../models/orderModel.js";

// ========================================
// CREATE STRIPE CHECKOUT SESSION
// ========================================
export const createCheckoutSession = async (req, res) => {
  let order;

  try {
    const { products: items, shippingAddress } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty",
      });
    }

    if (!shippingAddress || !shippingAddress.trim()) {
      return res.status(400).json({
        success: false,
        message: "Shipping address is required",
      });
    }

    if (items.length > 50) {
      return res.status(400).json({
        success: false,
        message: "Too many different products in your cart",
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

    if (productsFromDB.length !== new Set(productIds).size) {
      return res.status(400).json({
        success: false,
        message: "One or more products are unavailable",
      });
    }

    const orderProducts = [];
    const lineItems = [];
    const stockRequirements = new Map();

    let totalAmount = 0;

    for (const item of items) {
      const product = productsFromDB.find(
        (p) => p._id.toString() === String(item.product),
      );

      const quantity = Number(item.quantity);

      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new Error(`Invalid quantity for ${product.name}`);
      }

      const size = String(item.size || "").trim();
      const variantSku = String(item.variantSku || "").trim();

      let selectedVariant = null;

      if (product.variants.length > 0) {
        if (!variantSku) {
          throw new Error(`Please select a variant for ${product.name}`);
        }

        selectedVariant = product.variants.find(
          (variant) => variant.sku === variantSku,
        );

        if (!selectedVariant) {
          throw new Error(`Invalid variant for ${product.name}`);
        }

        if (selectedVariant.stock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        const variantSize = selectedVariant.options.find(
          (option) => option.name?.toLowerCase() === "size",
        )?.value;

        if (variantSize && size !== variantSize) {
          throw new Error(`Selected size does not match ${product.name}`);
        }
      } else {
        if (product.stock < quantity) {
          throw new Error(`Not enough stock for ${product.name}`);
        }

        if (product.size.length > 0) {
          if (!size || !product.size.includes(size)) {
            throw new Error(`Invalid size for ${product.name}`);
          }
        }
      }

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

      totalAmount += product.price * quantity;

      orderProducts.push({
        product: product._id,
        quantity,
        size,
        variantSku,
      });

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
          unit_amount: Math.round(product.price * 100),
        },
        quantity,
      });
    }

    // Check combined quantities for duplicate cart entries
    for (const requirement of stockRequirements.values()) {
      const product = productsFromDB.find(
        (p) => p._id.toString() === requirement.productId.toString(),
      );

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

    // Create pending order
    order = await Order.create({
      user: req.user._id,
      products: orderProducts,
      totalAmount: Number(totalAmount.toFixed(2)),
      shippingAddress,
      paymentMethod: "Stripe",
      paymentStatus: "Pending",
      status: "Pending",
    });

    const frontendURL = process.env.FRONTEND_URL || "http://localhost:5173";

    // Create Stripe session
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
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

      success_url: `${frontendURL}/checkout?payment=success&session_id={CHECKOUT_SESSION_ID}`,

      cancel_url: `${frontendURL}/checkout?payment=cancel`,

      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });

    order.stripeSessionId = session.id;
    await order.save();

    return res.status(200).json({
      success: true,
      url: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    // Remove the pending order if session creation failed
    if (order?._id) {
      await Order.findByIdAndDelete(order._id).catch(console.error);
    }

    console.error("Stripe Checkout Error:", error);

    return res.status(400).json({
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
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;

      if (session.payment_status === "paid") {
        const orderId = session.metadata?.orderId;

        const order = await Order.findById(orderId);

        if (!order) {
          console.error("Order not found for Stripe session:", session.id);
          return res.status(200).json({ received: true });
        }

        // Idempotency: never process the same paid order twice
        if (order.paymentStatus !== "Paid") {
          // Decrease inventory safely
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
                        stock: { $gte: requirement.quantity },
                      },
                    },
                  },
                  {
                    $inc: {
                      "variants.$.stock": -requirement.quantity,
                    },
                  },
                  { new: true },
                );
              } else {
                updatedProduct = await Product.findOneAndUpdate(
                  {
                    _id: requirement.productId,
                    stock: { $gte: requirement.quantity },
                  },
                  {
                    $inc: {
                      stock: -requirement.quantity,
                    },
                  },
                  { new: true },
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
            // Roll back earlier inventory changes if a later update fails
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
                  { _id: requirement.productId },
                  { $inc: { stock: requirement.quantity } },
                );
              }
            }

            // Payment was received but stock cannot be fulfilled.
            // Refund the customer rather than leaving an unpaid-looking order.
            if (session.payment_intent) {
              await stripe.refunds.create({
                payment_intent: session.payment_intent,
              });
            }

            order.paymentStatus = "Failed";
            await order.save();

            console.error("Stock update failed; refund initiated:", stockError);

            return res.status(200).json({ received: true });
          }

          order.paymentStatus = "Paid";
          order.status = "Processing";
          order.paidAt = new Date();
          await order.save();
        }
      }
    }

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
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe Webhook Processing Error:", error);

    // Non-2xx allows Stripe to retry webhook delivery
    return res.status(500).json({
      received: false,
      message: "Webhook processing failed",
    });
  }
};
