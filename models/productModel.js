import mongoose from "mongoose";

// ==============================
// VARIANT SCHEMA
// ==============================
const variantSchema = new mongoose.Schema(
  {
    sku: {
      type: String,
      trim: true,
      required: true,
    },

    stock: {
      type: Number,
      default: 0,
      min: 0,
    },

    options: [
      {
        name: {
          type: String,
          trim: true,
        },
        value: {
          type: String,
          trim: true,
        },
      },
    ],

    // VARIANT IMAGES
    images: [
      {
        url: {
          type: String,
          required: true,
        },
        publicId: {
          type: String,
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

// ==============================
// PRODUCT SCHEMA
// ==============================
const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
    },

    description: {
      type: String,
      required: [true, "Product description is required"],
      trim: true,
    },

    // PRODUCT PRICE
    price: {
      type: Number,
      required: [true, "Product price is required"],
      min: [0.01, "Price must be greater than zero"],
    },

    // MAIN PRODUCT IMAGE
    image: {
      type: String,
      required: [true, "Product image is required"],
    },

    // MULTIPLE PRODUCT IMAGES
    images: [
      {
        url: {
          type: String,
          required: true,
        },
        publicId: {
          type: String,
        },
      },
    ],

    imagePublicId: {
      type: String,
    },

    brand: {
      type: String,
      required: [true, "Brand is required"],
      trim: true,
    },

    category: {
      type: String,
      required: [true, "Category is required"],
      trim: true,
    },

    stock: {
      type: Number,
      default: 0,
      min: 0,
    },

    size: {
      type: [String],
      default: [],
    },

    variants: {
      type: [variantSchema],
      default: [],
    },

    // PRODUCT GENDER
    gender: {
      type: String,
      enum: ["His", "Her", "Unisex"],
      default: "Unisex",
    },

    // PRODUCT STATUS
    isPublished: {
      type: Boolean,
      default: true,
    },

    isFeatured: {
      type: Boolean,
      default: false,
    },

    isBestSeller: {
      type: Boolean,
      default: false,
    },

    // SALES COUNT
    salesCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  },
);

// ==============================
// CREATE MODEL
// ==============================
const Product = mongoose.model("Product", productSchema);

export default Product;
