import Product from "../models/productModel.js";
import cloudinary from "../config/cloudinary.js";

// ==============================
// PRICE VALIDATION
// ==============================
const parsePrice = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new Error("Product price is required");
  }

  const raw = String(value).trim();
  const price = Number(raw);

  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Please enter a valid product price");
  }

  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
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
// NORMALIZE PUBLIC ID
// ==============================
const normalizePublicId = (value) => String(value || "").trim();

// ==============================
// UNIQUE IMAGES
// ==============================
const uniqueImages = (images = []) => {
  const seen = new Set();

  return images.filter((image) => {
    if (!image?.url) return false;

    const key = normalizePublicId(image.publicId) || image.url;

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });
};

// ==============================
// UNIQUE UPLOAD FILES
// Avoid uploading the same file twice
// ==============================
const uniqueFiles = (files = []) => {
  const result = [];

  for (const file of files) {
    if (!file?.buffer) continue;

    const duplicate = result.some(
      (existing) =>
        existing.mimetype === file.mimetype &&
        existing.buffer.length === file.buffer.length &&
        existing.buffer.equals(file.buffer),
    );

    if (!duplicate) {
      result.push(file);
    }
  }

  return result;
};

// ==============================
// GET VARIANT COLOR
// ==============================
const getVariantColor = (variant) => {
  const colorOption = (variant.options || []).find(
    (option) => option.name.toLowerCase() === "color",
  );

  return colorOption?.value.trim().toLowerCase() || "";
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

  const seenSkus = new Set();

  return parsed.map((variant) => {
    const sku = String(variant.sku || "").trim();

    if (!sku) {
      throw new Error("Every variant must have a SKU");
    }

    if (seenSkus.has(sku)) {
      throw new Error(`Duplicate variant SKU: ${sku}`);
    }

    seenSkus.add(sku);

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
      sku,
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
  if (value === undefined || value === "") {
    return defaultValue;
  }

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

// Get files belonging to every size of one color.
// Exact duplicate files are uploaded only once.
const getVariantGroupFiles = (req, variants, colorKey, index) => {
  let files = [];

  if (colorKey) {
    variants.forEach((variant, variantIndex) => {
      if (getVariantColor(variant) === colorKey) {
        files.push(...getVariantFiles(req, variantIndex));
      }
    });
  } else {
    files = getVariantFiles(req, index);
  }

  return uniqueFiles(files);
};

// ==============================
// CLOUDINARY UPLOAD
// ==============================
const uploadProductImage = async (file) => {
  if (!file.buffer) {
    throw new Error("Image buffer missing. Check Multer memoryStorage.");
  }

  const base64Image =
    `data:${file.mimetype};base64,` + file.buffer.toString("base64");

  return cloudinary.uploader.upload(base64Image, {
    folder: "chronos-products",
    resource_type: "image",
  });
};

// ==============================
// UPLOAD MULTIPLE IMAGES
// ==============================
const uploadMultipleImages = async (files, uploadedPublicIds) => {
  const uploadedImages = [];

  for (const file of uniqueFiles(files)) {
    const uploaded = await uploadProductImage(file);

    uploadedPublicIds.push(uploaded.public_id);

    uploadedImages.push({
      url: uploaded.secure_url,
      publicId: uploaded.public_id,
    });
  }

  return uniqueImages(uploadedImages);
};

// ==============================
// CLOUDINARY CLEANUP
// ==============================
const deleteCloudinaryImages = async (publicIds) => {
  const uniqueIds = [
    ...new Set(publicIds.map(normalizePublicId).filter(Boolean)),
  ];

  for (const publicId of uniqueIds) {
    try {
      await cloudinary.uploader.destroy(publicId);
    } catch (error) {
      console.error("Cloudinary cleanup error:", error.message);
    }
  }
};

// ==============================
// GET PRODUCT PUBLIC IDS
// ==============================
const getProductPublicIds = (product) => {
  const ids = [];

  if (product.imagePublicId) {
    ids.push(product.imagePublicId);
  }

  (product.images || []).forEach((image) => {
    if (image.publicId) ids.push(image.publicId);
  });

  (product.variants || []).forEach((variant) => {
    (variant.images || []).forEach((image) => {
      if (image.publicId) ids.push(image.publicId);
    });
  });

  return [...new Set(ids.map(normalizePublicId).filter(Boolean))];
};

// ==============================
// PARSE REMOVED IMAGE IDS
// ==============================
const parseRemovedVariantImages = (value) => {
  if (value === undefined || value === null || value === "") {
    return new Set();
  }

  let parsed = value;

  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new Error("Invalid removed variant images data");
    }
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Removed variant images must be an array");
  }

  return new Set(
    parsed
      .filter((id) => typeof id === "string" && id.trim())
      .map(normalizePublicId),
  );
};

// ==============================
// FILTER REMOVED IMAGES
// ==============================
const filterRemovedImages = (images = [], removedImageIds = new Set()) => {
  return uniqueImages(
    images.filter((image) => {
      if (!image?.url) return false;

      const publicId = normalizePublicId(image.publicId);

      return !(publicId && removedImageIds.has(publicId));
    }),
  );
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
      throw new Error("Please fill all required fields");
    }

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

      if (oldMainImage) {
        mainImageFiles = [oldMainImage];
      }
    }

    if (mainImageFiles.length === 0) {
      throw new Error("Please select at least one product image");
    }

    const sizes = parseSizes(size);
    const parsedVariants = parseVariants(variants);

    const finalGender = parseGender(gender);
    const finalIsFeatured = parseBoolean(isFeatured);
    const finalIsPublished = parseBoolean(isPublished, true);
    const finalIsBestSeller = parseBoolean(isBestSeller);
    const finalSalesCount = parseSalesCount(salesCount, 0);

    const uploadedImages = await uploadMultipleImages(
      mainImageFiles,
      uploadedPublicIds,
    );

    const mainImage = uploadedImages[0];

    // ==============================
    // SHARE GALLERY BY COLOR
    // ==============================
    const colorImageCache = new Map();
    const finalVariants = [];

    for (let i = 0; i < parsedVariants.length; i++) {
      const variant = parsedVariants[i];
      const colorKey = getVariantColor(variant);

      let variantImages = [];

      if (colorKey && colorImageCache.has(colorKey)) {
        variantImages = colorImageCache.get(colorKey);
      } else {
        const variantFiles = getVariantGroupFiles(
          req,
          parsedVariants,
          colorKey,
          i,
        );

        variantImages = await uploadMultipleImages(
          variantFiles,
          uploadedPublicIds,
        );

        if (colorKey) {
          colorImageCache.set(colorKey, variantImages);
        }
      }

      finalVariants.push({
        ...variant,
        images: variantImages,
      });
    }

    // ==============================
    // SAVE PRODUCT
    // ==============================
    const product = await Product.create({
      name: finalName.trim(),
      description: description.trim(),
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
  let productSaved = false;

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
      removedVariantImages,
    } = req.body;

    const removedImageIds = parseRemovedVariantImages(removedVariantImages);

    // ==============================
    // PRODUCT INFORMATION
    // ==============================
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

    if (price !== undefined && price !== "") {
      product.price = parsePrice(price);
    }

    if (brand !== undefined) {
      product.brand = brand.trim();
    }

    if (category !== undefined) {
      product.category = category;
    }

    if (stock !== undefined && stock !== "") {
      if (!Number.isInteger(Number(stock)) || Number(stock) < 0) {
        throw new Error("Please enter valid stock");
      }

      product.stock = Number(stock);
    }

    if (size !== undefined) {
      product.size = parseSizes(size);
    }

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

    // Save existing Cloudinary IDs before changing galleries.
    const oldPublicIds = getProductPublicIds(product);

    // ==============================
    // MAIN PRODUCT IMAGES
    // ==============================
    let newMainImageFiles = getFiles(req, "images");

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

      product.images = uploadedImages;
      product.image = uploadedImages[0].url;
      product.imagePublicId = uploadedImages[0].publicId;
    }

    // ==============================
    // VARIANT IMAGES - SHARED BY COLOR
    // ==============================
    if (variants !== undefined) {
      const parsedVariants = parseVariants(variants);
      const oldVariants = product.variants || [];

      // Collect old galleries by color.
      const oldColorGalleries = new Map();
      const oldSkuGalleries = new Map();

      oldVariants.forEach((oldVariant) => {
        const colorKey = getVariantColor(oldVariant);
        const oldImages = oldVariant.images || [];

        if (colorKey) {
          const existing = oldColorGalleries.get(colorKey) || [];

          oldColorGalleries.set(
            colorKey,
            uniqueImages([...existing, ...oldImages]),
          );
        } else {
          oldSkuGalleries.set(String(oldVariant.sku || "").trim(), oldImages);
        }
      });

      const colorImageCache = new Map();
      const finalVariants = [];

      for (let i = 0; i < parsedVariants.length; i++) {
        const variant = parsedVariants[i];
        const colorKey = getVariantColor(variant);

        let variantImages = [];

        if (colorKey && colorImageCache.has(colorKey)) {
          // Reuse the gallery already prepared for this color.
          variantImages = colorImageCache.get(colorKey);
        } else {
          // Preserve the existing gallery for this color.
          const oldImages = colorKey
            ? oldColorGalleries.get(colorKey) || []
            : oldSkuGalleries.get(variant.sku) || [];

          variantImages = filterRemovedImages(oldImages, removedImageIds);

          // Gather new uploads for this color.
          const variantFiles = getVariantGroupFiles(
            req,
            parsedVariants,
            colorKey,
            i,
          );

          if (variantFiles.length > 0) {
            const uploadedImages = await uploadMultipleImages(
              variantFiles,
              uploadedPublicIds,
            );

            variantImages = uniqueImages([...variantImages, ...uploadedImages]);
          }

          if (colorKey) {
            colorImageCache.set(colorKey, variantImages);
          }
        }

        finalVariants.push({
          ...variant,
          images: variantImages,
        });
      }

      product.variants = finalVariants;
      product.markModified("variants");

      console.log(
        "Updated shared color galleries:",
        finalVariants.map((variant) => ({
          sku: variant.sku,
          color: getVariantColor(variant),
          imageCount: variant.images.length,
        })),
      );
    }

    // ==============================
    // SAVE PRODUCT
    // ==============================
    await product.save();
    productSaved = true;

    // ==============================
    // DELETE UNUSED CLOUDINARY IMAGES
    // ==============================
    const retainedIds = getProductPublicIds(product);

    const idsToDelete = oldPublicIds.filter(
      (publicId) => !retainedIds.includes(publicId),
    );

    await deleteCloudinaryImages(idsToDelete);

    return res.status(200).json({
      success: true,
      message: "Product updated successfully",
      product,
    });
  } catch (error) {
    console.error("Product update error:", error);

    if (!productSaved) {
      await deleteCloudinaryImages(uploadedPublicIds);
    }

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

    const publicIds = getProductPublicIds(product);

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
