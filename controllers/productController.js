import Product from "../models/productModel.js";
import cloudinary from "../config/cloudinary.js";

// ==============================
// PRICE VALIDATION
// ==============================
const parsePrice = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new Error("Product price is required");
  }

  const price = Number(String(value).trim());

  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Please enter a valid product price");
  }

  // Preserve the entered decimal value, up to 2 decimal places.
  if (!/^\d+(\.\d{1,2})?$/.test(String(value).trim())) {
    throw new Error("Price can have a maximum of 2 decimal places");
  }

  return price;
};

// ==============================
// PARSE SIZES
// ==============================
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

// ==============================
// PARSE VARIANTS
// ==============================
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
      name: String(option.name || "")
        .trim()
        .toLowerCase(),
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

// ==============================
// PARSE BOOLEAN
// ==============================
const parseBoolean = (value, defaultValue = false) => {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }

  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;

  throw new Error("Invalid boolean value");
};

// ==============================
// PARSE GENDER
// ==============================
const parseGender = (gender) => {
  const value = gender || "Unisex";

  if (!["His", "Her", "Unisex"].includes(value)) {
    throw new Error("Gender must be His, Her, or Unisex");
  }

  return value;
};

// ==============================
// PARSE SALES COUNT
// ==============================
const parseSalesCount = (value, defaultValue = 0) => {
  if (value === undefined || value === "") return defaultValue;

  const count = Number(value);

  if (!Number.isInteger(count) || count < 0) {
    throw new Error("Sales count must be a valid non-negative integer");
  }

  return count;
};

// ==============================
// GET MULTER FILES
// ==============================
const getAllFiles = (req) => {
  if (Array.isArray(req.files)) return req.files;

  if (req.files && typeof req.files === "object") {
    return Object.values(req.files).flat();
  }

  return req.file ? [req.file] : [];
};

const getFiles = (req, fieldName) =>
  getAllFiles(req).filter((file) => file.fieldname === fieldName);

const getFile = (req, fieldName) => getFiles(req, fieldName)[0];

const getVariantFiles = (req, index) => getFiles(req, `variantImages_${index}`);

// ==============================
// CLOUDINARY UPLOAD
// ==============================
const uploadProductImage = async (file) => {
  if (!file.buffer) {
    throw new Error("Image buffer missing. Check Multer memoryStorage.");
  }

  const base64Image = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`;

  return cloudinary.uploader.upload(base64Image, {
    folder: "chronos-products",
    resource_type: "image",
  });
};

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

// ==============================
// CLOUDINARY CLEANUP
// ==============================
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
      !brand?.trim() ||
      !category
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill all required fields",
      });
    }

    // EXACT PRICE RECEIVED FROM FRONTEND
    const parsedPrice = parsePrice(price);

    if (
      stock !== undefined &&
      stock !== "" &&
      (!Number.isInteger(Number(stock)) || Number(stock) < 0)
    ) {
      throw new Error("Please enter valid stock");
    }

    let mainImageFiles = getFiles(req, "images");

    if (mainImageFiles.length === 0) {
      const oldMainImage = getFile(req, "image");
      if (oldMainImage) mainImageFiles = [oldMainImage];
    }

    if (mainImageFiles.length === 0) {
      throw new Error("Please select at least one product image");
    }

    const sizes = parseSizes(size);
    const parsedVariants = parseVariants(variants);

    const finalGender = parseGender(gender);
    const finalIsFeatured = parseBoolean(isFeatured, false);
    const finalIsPublished = parseBoolean(isPublished, true);
    const finalIsBestSeller = parseBoolean(isBestSeller, false);
    const finalSalesCount = parseSalesCount(salesCount, 0);

    const uploadedImages = await uploadMultipleImages(
      mainImageFiles,
      uploadedPublicIds,
    );

    const mainImage = uploadedImages[0];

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

    const product = await Product.create({
      name: finalName.trim(),
      description: description.trim(),

      // No additional amount is added here.
      price: parsedPrice,

      image: mainImage.url,
      imagePublicId: mainImage.publicId,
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
    const products = await Product.find().sort({ createdAt: -1 });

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

    if (productName !== undefined || name !== undefined) {
      const updatedName = productName ?? name;

      if (!updatedName?.trim()) {
        throw new Error("Product name cannot be empty");
      }

      product.name = updatedName.trim();
    }

    if (description !== undefined) {
      product.description = description.trim();
    }

    // PRICE UPDATE
    if (price !== undefined && price !== "") {
      product.price = parsePrice(price);
    }

    if (brand !== undefined) product.brand = brand.trim();
    if (category !== undefined) product.category = category;

    if (stock !== undefined && stock !== "") {
      if (!Number.isInteger(Number(stock)) || Number(stock) < 0) {
        throw new Error("Please enter valid stock");
      }

      product.stock = Number(stock);
    }

    if (size !== undefined) product.size = parseSizes(size);

    if (gender !== undefined && gender !== "") {
      product.gender = parseGender(gender);
    }

    if (isFeatured !== undefined) {
      product.isFeatured = parseBoolean(isFeatured);
    }

    if (isPublished !== undefined) {
      product.isPublished = parseBoolean(isPublished);
    }

    if (isBestSeller !== undefined) {
      product.isBestSeller = parseBoolean(isBestSeller);
    }

    if (salesCount !== undefined && salesCount !== "") {
      product.salesCount = parseSalesCount(salesCount);
    }

    const oldPublicIds = [];

    // MAIN IMAGES
    let newMainImageFiles = getFiles(req, "images");

    if (newMainImageFiles.length === 0) {
      const oldMainImage = getFile(req, "image");
      if (oldMainImage) newMainImageFiles = [oldMainImage];
    }

    if (newMainImageFiles.length > 0) {
      const uploadedImages = await uploadMultipleImages(
        newMainImageFiles,
        uploadedPublicIds,
      );

      product.images.forEach((img) => {
        if (img.publicId) oldPublicIds.push(img.publicId);
      });

      if (product.imagePublicId) {
        oldPublicIds.push(product.imagePublicId);
      }

      product.images = uploadedImages;
      product.image = uploadedImages[0].url;
      product.imagePublicId = uploadedImages[0].publicId;
    }

    // VARIANTS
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

        if (variantFiles.length > 0) {
          const uploadedVariantImages = await uploadMultipleImages(
            variantFiles,
            uploadedPublicIds,
          );

          variantImages = uploadedVariantImages;

          existingVariant?.images.forEach((img) => {
            if (img.publicId) oldPublicIds.push(img.publicId);
          });
        }

        finalVariants.push({
          ...variant,
          images: variantImages,
        });
      }

      oldVariants.forEach((old) => {
        const stillExists = finalVariants.some(
          (variant) => variant.sku === old.sku,
        );

        if (!stillExists) {
          old.images.forEach((img) => {
            if (img.publicId) oldPublicIds.push(img.publicId);
          });
        }
      });

      product.variants = finalVariants;
    }

    await product.save();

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

    if (product.imagePublicId) {
      publicIds.push(product.imagePublicId);
    }

    product.images.forEach((img) => {
      if (img.publicId) publicIds.push(img.publicId);
    });

    product.variants.forEach((variant) => {
      variant.images.forEach((img) => {
        if (img.publicId) publicIds.push(img.publicId);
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
