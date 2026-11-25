import Product from "../models/productModel.js";
import cloudinary from "../config/cloudinary.js";

// ------------------------------
// PARSE SIZES
// ------------------------------
const parseSizes = (size) => {
  if (!size) return [];

  let sizes = size;

  if (typeof sizes === "string") {
    try {
      sizes = JSON.parse(sizes);
    } catch {
      sizes = sizes.split(",");
    }
  }

  if (!Array.isArray(sizes)) {
    throw new Error("Sizes must be an array");
  }

  return [
    ...new Set(
      sizes.map((item) => String(item).trim().toUpperCase()).filter(Boolean),
    ),
  ];
};

// ------------------------------
// PARSE VARIANTS
// ------------------------------
const parseVariants = (variants) => {
  if (!variants) return [];

  const parsed = typeof variants === "string" ? JSON.parse(variants) : variants;

  if (!Array.isArray(parsed)) {
    throw new Error("Variants must be an array");
  }

  return parsed.map((variant) => {
    if (!variant.sku?.trim()) {
      throw new Error("Every variant must have a SKU");
    }

    const stock = Number(variant.stock);

    if (!Number.isInteger(stock) || stock < 0) {
      throw new Error("Variant stock must be a valid non-negative integer");
    }

    const options = (variant.options || []).map((option) => ({
      name: String(option.name || "").trim(),
      value: String(option.value || "").trim(),
    }));

    if (options.some((option) => !option.name || !option.value)) {
      throw new Error("Every variant option needs a name and value");
    }

    return {
      sku: variant.sku.trim(),
      stock,
      options,
    };
  });
};

// ------------------------------
// PARSE BOOLEAN
// ------------------------------
const parseBoolean = (value, defaultValue = false) => {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;

  throw new Error("Invalid boolean value");
};

// ------------------------------
// PARSE GENDER
// ------------------------------
const parseGender = (gender) => {
  const value = gender || "Unisex";

  if (!["His", "Her", "Unisex"].includes(value)) {
    throw new Error("Gender must be His, Her, or Unisex");
  }

  return value;
};

// ------------------------------
// PARSE SALES COUNT
// ------------------------------
const parseSalesCount = (value, defaultValue = 0) => {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  const count = Number(value);

  if (!Number.isInteger(count) || count < 0) {
    throw new Error("Sales count must be a valid non-negative integer");
  }

  return count;
};

// ------------------------------
// GET FILES FROM MULTER
// Supports upload.any() and upload.fields()
// ------------------------------
const getAllFiles = (req) => {
  if (Array.isArray(req.files)) {
    return req.files;
  }

  if (req.files && typeof req.files === "object") {
    return Object.values(req.files).flat();
  }

  return req.file ? [req.file] : [];
};

const getFiles = (req, fieldName) => {
  return getAllFiles(req).filter((file) => file.fieldname === fieldName);
};

const getFile = (req, fieldName) => {
  return getFiles(req, fieldName)[0];
};

const getVariantFiles = (req, index) => {
  return getFiles(req, `variantImages_${index}`);
};

// ------------------------------
// CLOUDINARY IMAGE UPLOAD
// ------------------------------
const uploadProductImage = async (file) => {
  const base64Image = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`;

  return cloudinary.uploader.upload(base64Image, {
    folder: "chronos-products",
    resource_type: "image",
  });
};

// ------------------------------
// UPLOAD MULTIPLE IMAGES
// ------------------------------
const uploadMultipleImages = async (files, uploadedPublicIds) => {
  const uploadedImages = [];

  for (const file of files) {
    const uploaded = await uploadProductImage(file);

    uploadedPublicIds.push(uploaded.public_id);

    uploadedImages.push({
      url: uploaded.secure_url,
      publicId: uploaded.public_id,
    });
  }

  return uploadedImages;
};

// ------------------------------
// CLOUDINARY CLEANUP
// ------------------------------
const deleteCloudinaryImages = async (publicIds) => {
  const uniqueIds = [...new Set(publicIds.filter(Boolean))];

  for (const publicId of uniqueIds) {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      console.error("Cloudinary cleanup error:", error);
    }
  }
};

// ==============================
// CREATE PRODUCT
// ==============================
export const createProduct = async (req, res) => {
  const uploadedPublicIds = [];

  try {
    const {
      productName,
      name,
      description,
      price,
      brand,
      category,
      stock,
      size,
      variants,
      gender,
      isFeatured,
      isPublished,
      isBestSeller,
      salesCount,
    } = req.body;

    const finalName = productName || name;

    if (
      !finalName?.trim() ||
      !description?.trim() ||
      price === undefined ||
      price === "" ||
      !brand?.trim() ||
      !category
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill all required fields",
      });
    }

    if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid price",
      });
    }

    if (
      stock !== undefined &&
      stock !== "" &&
      (!Number.isInteger(Number(stock)) || Number(stock) < 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Please enter valid stock",
      });
    }

    // Prefer the multiple images field.
    // Fall back to the old single image field for compatibility.
    let mainImageFiles = getFiles(req, "images");

    if (mainImageFiles.length === 0) {
      const oldMainImage = getFile(req, "image");

      if (oldMainImage) {
        mainImageFiles = [oldMainImage];
      }
    }

    if (mainImageFiles.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please select at least one product image",
      });
    }

    const sizes = parseSizes(size);
    const parsedVariants = parseVariants(variants);

    const finalGender = parseGender(gender);
    const finalIsFeatured = parseBoolean(isFeatured, false);
    const finalIsPublished = parseBoolean(isPublished, true);
    const finalIsBestSeller = parseBoolean(isBestSeller, false);
    const finalSalesCount = parseSalesCount(salesCount, 0);

    // UPLOAD ALL MAIN PRODUCT IMAGES
    const uploadedImages = await uploadMultipleImages(
      mainImageFiles,
      uploadedPublicIds,
    );

    // First image becomes the main image.
    const mainImage = uploadedImages[0];

    // UPLOAD VARIANT IMAGES
    const finalVariants = [];

    for (let i = 0; i < parsedVariants.length; i++) {
      const variant = parsedVariants[i];

      const variantFiles = getVariantFiles(req, i);

      const variantImages = await uploadMultipleImages(
        variantFiles,
        uploadedPublicIds,
      );

      finalVariants.push({
        ...variant,
        images: variantImages,
      });
    }

    // SAVE PRODUCT
    const product = await Product.create({
      name: finalName.trim(),
      description: description.trim(),
      price: Number(price),

      image: mainImage.url,
      imagePublicId: mainImage.publicId,

      // MULTIPLE MAIN IMAGES
      images: uploadedImages,

      brand: brand.trim(),
      category,

      stock: Number(stock) || 0,
      size: sizes,
      variants: finalVariants,

      gender: finalGender,
      isFeatured: finalIsFeatured,
      isPublished: finalIsPublished,
      isBestSeller: finalIsBestSeller,
      salesCount: finalSalesCount,
    });

    return res.status(201).json({
      success: true,
      message: "Product added successfully",
      product,
    });
  } catch (error) {
    console.error("Product creation error:", error);

    await deleteCloudinaryImages(uploadedPublicIds);

    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// ==============================
// GET ALL PRODUCTS
// ==============================
export const getAllProducts = async (req, res) => {
  try {
    const products = await Product.find().sort({
      createdAt: -1,
    });

    return res.status(200).json({
      success: true,
      count: products.length,
      products,
    });
  } catch (error) {
    console.error("Get products error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==============================
// GET SINGLE PRODUCT
// ==============================
export const getSingleProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      product,
    });
  } catch (error) {
    console.error("Get single product error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ==============================
// UPDATE PRODUCT
// ==============================
export const updateProduct = async (req, res) => {
  const uploadedPublicIds = [];

  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    const {
      productName,
      name,
      description,
      price,
      brand,
      category,
      stock,
      size,
      variants,
      gender,
      isFeatured,
      isPublished,
      isBestSeller,
      salesCount,
    } = req.body;

    // PRODUCT NAME
    if (productName !== undefined || name !== undefined) {
      const updatedName = productName ?? name;

      if (!updatedName?.trim()) {
        return res.status(400).json({
          success: false,
          message: "Product name cannot be empty",
        });
      }

      product.name = updatedName.trim();
    }

    // DESCRIPTION
    if (description !== undefined) {
      product.description = description.trim();
    }

    // PRICE
    if (price !== undefined && price !== "") {
      if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid price",
        });
      }

      product.price = Number(price);
    }

    // BRAND
    if (brand !== undefined) {
      product.brand = brand.trim();
    }

    // CATEGORY
    if (category !== undefined) {
      product.category = category;
    }

    // STOCK
    if (stock !== undefined && stock !== "") {
      if (!Number.isInteger(Number(stock)) || Number(stock) < 0) {
        return res.status(400).json({
          success: false,
          message: "Please enter valid stock",
        });
      }

      product.stock = Number(stock);
    }

    // SIZES
    if (size !== undefined) {
      product.size = parseSizes(size);
    }

    // GENDER
    if (gender !== undefined && gender !== "") {
      product.gender = parseGender(gender);
    }

    // PRODUCT STATUS
    if (isFeatured !== undefined) {
      product.isFeatured = parseBoolean(isFeatured);
    }

    if (isPublished !== undefined) {
      product.isPublished = parseBoolean(isPublished);
    }

    if (isBestSeller !== undefined) {
      product.isBestSeller = parseBoolean(isBestSeller);
    }

    // SALES COUNT
    if (salesCount !== undefined && salesCount !== "") {
      product.salesCount = parseSalesCount(salesCount);
    }

    const oldPublicIds = [];

    // REPLACE MAIN PRODUCT IMAGES
    let newMainImageFiles = getFiles(req, "images");

    // Support old single-image edit forms too.
    if (newMainImageFiles.length === 0) {
      const oldMainImage = getFile(req, "image");

      if (oldMainImage) {
        newMainImageFiles = [oldMainImage];
      }
    }

    if (newMainImageFiles.length > 0) {
      const uploadedImages = await uploadMultipleImages(
        newMainImageFiles,
        uploadedPublicIds,
      );

      // Collect old gallery image IDs.
      product.images.forEach((img) => {
        if (img.publicId) {
          oldPublicIds.push(img.publicId);
        }
      });

      // Include old legacy image ID if it isn't already in the gallery.
      if (product.imagePublicId) {
        oldPublicIds.push(product.imagePublicId);
      }

      product.images = uploadedImages;

      // Keep legacy main image fields synchronized.
      product.image = uploadedImages[0].url;
      product.imagePublicId = uploadedImages[0].publicId;
    }

    // UPDATE VARIANTS
    if (variants !== undefined) {
      const parsedVariants = parseVariants(variants);

      const oldVariants = product.variants;
      const finalVariants = [];

      for (let i = 0; i < parsedVariants.length; i++) {
        const variant = parsedVariants[i];

        const existingVariant = oldVariants.find(
          (old) => old.sku === variant.sku,
        );

        const variantFiles = getVariantFiles(req, i);

        let variantImages = existingVariant
          ? existingVariant.images.map((img) => ({
              url: img.url,
              publicId: img.publicId,
            }))
          : [];

        // Replace variant images when new images are uploaded.
        if (variantFiles.length > 0) {
          const uploadedVariantImages = await uploadMultipleImages(
            variantFiles,
            uploadedPublicIds,
          );

          variantImages = uploadedVariantImages;

          existingVariant?.images.forEach((img) => {
            if (img.publicId) {
              oldPublicIds.push(img.publicId);
            }
          });
        }

        finalVariants.push({
          ...variant,
          images: variantImages,
        });
      }

      // CLEAN UP REMOVED VARIANTS
      oldVariants.forEach((old) => {
        const stillExists = finalVariants.some(
          (variant) => variant.sku === old.sku,
        );

        if (!stillExists) {
          old.images.forEach((img) => {
            if (img.publicId) {
              oldPublicIds.push(img.publicId);
            }
          });
        }
      });

      product.variants = finalVariants;
    }

    await product.save();

    // Delete old images only after successful database save.
    await deleteCloudinaryImages(oldPublicIds);

    return res.status(200).json({
      success: true,
      message: "Product updated successfully",
      product,
    });
  } catch (error) {
    console.error("Product update error:", error);

    await deleteCloudinaryImages(uploadedPublicIds);

    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

// ==============================
// DELETE PRODUCT
// ==============================
export const deleteProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    const publicIds = [];

    // MAIN IMAGE
    if (product.imagePublicId) {
      publicIds.push(product.imagePublicId);
    }

    // MAIN GALLERY IMAGES
    product.images.forEach((img) => {
      if (img.publicId) {
        publicIds.push(img.publicId);
      }
    });

    // VARIANT IMAGES
    product.variants.forEach((variant) => {
      variant.images.forEach((img) => {
        if (img.publicId) {
          publicIds.push(img.publicId);
        }
      });
    });

    await Product.findByIdAndDelete(req.params.id);

    await deleteCloudinaryImages(publicIds);

    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });
  } catch (error) {
    console.error("Product deletion error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
