import stripe from "../config/stripe.js";
import Product from "../models/productModel.js";

export const createCheckoutSession = async (req, res) => {
  try {
    const { items } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        message: "Your cart is empty",
      });
    }

    const productIds = items.map((item) => item.productId);

    const products = await Product.find({
      _id: { $in: productIds },
      isPublished: true,
    });

    if (products.length !== new Set(productIds).size) {
      return res.status(400).json({
        message: "One or more products are unavailable",
      });
    }

    const lineItems = items.map((item) => {
      const product = products.find((p) => p._id.toString() === item.productId);

      const quantity = Number(item.quantity);

      if (
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > product.stock
      ) {
        throw new Error(`Invalid quantity for ${product.name}`);
      }

      return {
        price_data: {
          currency: "aed",
          product_data: {
            name: product.name,
          },
          unit_amount: Math.round(product.price * 100),
        },
        quantity,
      };
    });

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",
      line_items: lineItems,
      success_url: `${process.env.FRONTEND_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.FRONTEND_URL}/checkout`,
    });

    res.status(200).json({
      success: true,
      url: session.url,
    });
  } catch (error) {
    console.error("Stripe Error:", error);

    res.status(500).json({
      message: error.message || "Payment session creation failed",
    });
  }
};
