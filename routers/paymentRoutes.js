import express from "express";
import { protect } from "../middleware/authMiddleware.js";

import {
  createCheckoutSession,
  verifyCheckoutSession,
} from "../controllers/paymentController.js";

const router = express.Router();

// Create Stripe Checkout session
router.post("/create-checkout-session", protect, createCheckoutSession);

// Verify payment and retrieve receipt
router.get("/verify-session/:sessionId", protect, verifyCheckoutSession);

export default router;
