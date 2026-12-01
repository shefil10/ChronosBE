import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    // CUSTOMER
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // ORDER PRODUCTS
    products: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },

        quantity: {
          type: Number,
          required: true,
          min: 1,
        },

        size: {
          type: String,
          default: "",
          trim: true,
        },

        // Selected product variant SKU
        variantSku: {
          type: String,
          default: "",
          trim: true,
        },
      },
    ],

    // TOTAL ORDER AMOUNT
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    // ORDER STATUS
    status: {
      type: String,
      enum: ["Pending", "Processing", "Shipped", "Delivered", "Cancelled"],
      default: "Pending",
    },

    // PAYMENT STATUS
    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Failed"],
      default: "Pending",
    },

    // PAYMENT METHOD
    paymentMethod: {
      type: String,
      enum: ["Stripe"],
      default: "Stripe",
    },

    // STRIPE CHECKOUT SESSION
    stripeSessionId: {
      type: String,
      default: null,
    },

    // PAYMENT COMPLETION DATE
    paidAt: {
      type: Date,
      default: null,
    },

    // SHIPPING ADDRESS
    shippingAddress: {
      type: String,
      required: true,
      trim: true,
    },
  },
  {
    timestamps: true,
  },
);

// Prevent the same Stripe session from being linked to multiple orders
orderSchema.index(
  { stripeSessionId: 1 },
  {
    unique: true,
    sparse: true,
  },
);

const Order = mongoose.model("Order", orderSchema);

export default Order;
