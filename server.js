import "dotenv/config";

import express from "express";
import cors from "cors";
import connectDB from "./config/connectDB.js";

import authRouter from "./routers/authRouter.js";
import userRouter from "./routers/userRouter.js";
import productRouter from "./routers/productRouter.js";
import orderRouter from "./routers/orderRouter.js";
import categoryRouter from "./routers/categoryRouter.js";
import brandRouter from "./routers/brandRoutes.js";
import paymentRoutes from "./routers/paymentRoutes.js";

import { stripeWebhook } from "./controllers/paymentController.js";

const app = express();

app.use(
  cors({
    origin: [
      "http://localhost:5173",
      "http://localhost:5174",
      "http://127.0.0.1:5173",
      "http://127.0.0.1:5174",
    ],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// IMPORTANT: Webhook must come BEFORE express.json()
app.post(
  "/api/v1/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook,
);

// Normal JSON middleware
app.use(express.json());

// Existing routes
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/products", productRouter);
app.use("/api/v1/orders", orderRouter);
app.use("/api/v1/categories", categoryRouter);
app.use("/api/v1/brands", brandRouter);
app.use("/api/v1/payments", paymentRoutes);

app.get("/", (req, res) => {
  res.send("Welcome to CHRONOS Backend");
});

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    await connectDB();

    app.listen(PORT, () => {
      console.log(`CHRONOS Backend running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Backend startup failed:", error);
  }
};

startServer();
