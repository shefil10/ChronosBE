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
// NORMALIZE COLOR
// ==============================
const normalizeColor = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();

// ==============================
// NORMALIZE PUBLIC ID
// ==============================
const normalizePublicId = (value) => String(value || "").trim();

// ==============================
// GET COLOR FROM VARIANT
// ==============================
const getVariantColor = (variant) => {
  const colorOption = (variant.options || []).find((option) =>
    ["color", "colour", "colors", "colours"].includes(
      String(option.name || "")
        .trim()
        .toLowerCase(),
    ),
  );

  return normalizeColor(colorOption?.value);
};

// ==============================
// GET UNIQUE IMAGES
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

  for (const file of files) {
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
      console.error("Cloudinary cleanup error:", error);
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
      // Preserve images without a publicId.
      if (!image?.url) return false;

      const publicId = normalizePublicId(image.publicId);

      // Remove only images whose publicId was selected.
      if (publicId && removedImageIds.has(publicId)) {
        return false;
      }

      return true;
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
      return res.status(400).json({
        success: false,
        message: "Please fill all required fields",
      });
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
    const finalIsFeatured = parseBoolean(isFeatured, false);
    const finalIsPublished = parseBoolean(isPublished, true);
    const finalIsBestSeller = parseBoolean(isBestSeller, false);
    const finalSalesCount = parseSalesCount(salesCount, 0);

    const uploadedImages = await uploadMultipleImages(
      mainImageFiles,
      uploadedPublicIds,
    );

    const mainImage = uploadedImages[0];

    // Upload variant images once per colour.
    const colorImageCache = new Map();
    const finalVariants = [];

    for (let i = 0; i < parsedVariants.length; i++) {
      const variant = parsedVariants[i];
      const color = getVariantColor(variant);

      let variantImages = [];

      if (color) {
        if (colorImageCache.has(color)) {
          variantImages = colorImageCache.get(color);
        } else {
          const variantFiles = getVariantFiles(req, i);

          variantImages = await uploadMultipleImages(
            variantFiles,
            uploadedPublicIds,
          );

          colorImageCache.set(color, variantImages);
        }
      } else {
        const variantFiles = getVariantFiles(req, i);

        variantImages = await uploadMultipleImages(
          variantFiles,
          uploadedPublicIds,
        );
      }

      finalVariants.push({
        ...variant,
        images: variantImages,
      });
    }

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

    console.log("Variant image IDs requested for removal:", [
      ...removedImageIds,
    ]);

    // PRODUCT INFORMATION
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

    // Keep old IDs for cleanup after successful save.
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
    // VARIANTS
    // ==============================
    if (variants !== undefined) {
      const parsedVariants = parseVariants(variants);
      const oldVariants = product.variants || [];

      const colorImageCache = new Map();

      // Build existing colour galleries, excluding selected images.
      oldVariants.forEach((oldVariant) => {
        const color = getVariantColor(oldVariant);

        if (!color) return;

        const existingImages = filterRemovedImages(
          (oldVariant.images || []).map((image) => ({
            url: image.url,
            publicId: image.publicId,
          })),
          removedImageIds,
        );

        if (!colorImageCache.has(color)) {
          colorImageCache.set(color, existingImages);
        } else {
          colorImageCache.set(
            color,
            uniqueImages([...colorImageCache.get(color), ...existingImages]),
          );
        }
      });

      // Find newly uploaded files for each colour.
      const newColorFiles = new Map();

      parsedVariants.forEach((variant, index) => {
        const color = getVariantColor(variant);

        if (!color || newColorFiles.has(color)) {
          return;
        }

        const files = getVariantFiles(req, index);

        if (files.length > 0) {
          newColorFiles.set(color, files);
        }
      });

      // Build updated variants.
      const finalVariants = [];

      for (let i = 0; i < parsedVariants.length; i++) {
        const variant = parsedVariants[i];
        const color = getVariantColor(variant);

        let variantImages = [];

        if (color) {
          if (newColorFiles.has(color)) {
            const cacheKey = `uploaded:${color}`;

            if (colorImageCache.has(cacheKey)) {
              variantImages = colorImageCache.get(cacheKey);
            } else {
              const uploaded = await uploadMultipleImages(
                newColorFiles.get(color),
                uploadedPublicIds,
              );

              colorImageCache.set(cacheKey, uploaded);
              variantImages = uploaded;
            }
          } else {
            // Use the existing gallery after filtering removed IDs.
            variantImages = colorImageCache.get(color) || [];
          }
        } else {
          // No-colour variants retain their own gallery.
          const existingVariant = oldVariants.find(
            (old) => old.sku === variant.sku,
          );

          variantImages = filterRemovedImages(
            (existingVariant?.images || []).map((image) => ({
              url: image.url,
              publicId: image.publicId,
            })),
            removedImageIds,
          );

          const variantFiles = getVariantFiles(req, i);

          if (variantFiles.length > 0) {
            variantImages = await uploadMultipleImages(
              variantFiles,
              uploadedPublicIds,
            );
          }
        }

        finalVariants.push({
          ...variant,
          images: variantImages,
        });
      }

      product.variants = finalVariants;

      // Tell Mongoose the variants array has changed.
      product.markModified("variants");

      console.log(
        "Variant images remaining after removal:",
        finalVariants.map((variant) => ({
          sku: variant.sku,
          color: getVariantColor(variant),
          images: variant.images,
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

    // If saving failed, delete only newly uploaded images.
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
