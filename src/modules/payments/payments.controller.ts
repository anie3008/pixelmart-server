import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import type { ClientSession, OptionalUnlessRequiredId } from "mongodb";
import Stripe from "stripe";
import { env } from "../../config/env.ts";
import { stripe } from "../../config/stripe.ts";
import { getMongoClient } from "../../db/mongo.ts";
import {
  cartsCollection,
  ensureCartIndexes,
  ensureOrderIndexes,
  ensurePaymentIndexes,
  orderItemsCollection,
  ordersCollection,
  paymentsCollection,
} from "../../db/collections.ts";
import { HttpError } from "../../lib/httpError.ts";
import type { OrderDocument } from "../orders/orders.types.ts";
import type { PaymentDocument, PaymentStatus } from "./payments.types.ts";

function parseObjectId(value: unknown, fieldName: string): ObjectId {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    throw new HttpError(400, `Invalid ${fieldName}.`);
  }
  return new ObjectId(value);
}

function getFrontendBaseUrl(): string {
  const configured = process.env.FRONTEND_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  return "http://localhost:3000";
}

function isTransactionNotSupported(error: unknown): boolean {
  const mongoError = error as { code?: number; codeName?: string; message?: string };
  const message = (mongoError.message ?? "").toLowerCase();
  return (
    mongoError.code === 20 ||
    mongoError.codeName === "IllegalOperation" ||
    message.includes("transaction numbers are only allowed") ||
    message.includes("replica set") ||
    message.includes("transactions are not supported")
  );
}

async function ensureIndexes(): Promise<void> {
  await ensureOrderIndexes();
  await ensurePaymentIndexes();
  await ensureCartIndexes();
}

function mapSessionPaymentIntentId(session: Stripe.Checkout.Session): string | undefined {
  const paymentIntent = session.payment_intent;
  if (typeof paymentIntent === "string") {
    return paymentIntent;
  }
  if (paymentIntent && typeof paymentIntent === "object" && "id" in paymentIntent) {
    return (paymentIntent as { id: string }).id;
  }
  return undefined;
}

async function findOwnedOrderOrThrow(orderId: ObjectId, buyerId: string): Promise<OrderDocument> {
  const order = await ordersCollection().findOne({ _id: orderId });
  if (!order) {
    throw new HttpError(404, "Order not found.");
  }
  if (order.buyerId !== buyerId) {
    throw new HttpError(403, "You do not have access to this order.");
  }
  return order;
}

async function respondWithExistingSession(
  res: Response,
  orderId: ObjectId,
  payment: PaymentDocument,
  checkoutUrl: string,
): Promise<void> {
  res.status(200).json({
    success: true,
    message: "Checkout session already exists.",
    data: {
      orderId: orderId.toString(),
      paymentId: payment._id.toString(),
      stripeSessionId: payment.stripeSessionId,
      checkoutUrl,
    },
  });
}

export async function createCheckoutSession(req: Request, res: Response): Promise<void> {
  await ensureIndexes();

  const user = req.user;
  if (!user) {
    throw new HttpError(401, "Authentication required.");
  }

  const orderId = parseObjectId(req.body?.orderId, "orderId");
  const order = await findOwnedOrderOrThrow(orderId, user.id);

  if (order.status === "paid") {
    throw new HttpError(409, "This order has already been paid.");
  }
  if (order.status === "cancelled") {
    throw new HttpError(400, "This order cannot be paid.");
  }

  const successfulPayment = await paymentsCollection().findOne({
    orderId: order._id,
    status: "succeeded",
  });
  if (successfulPayment) {
    throw new HttpError(409, "This order has already been paid.");
  }

  const existingPayment = await paymentsCollection().findOne(
    { orderId: order._id },
    { sort: { createdAt: -1 } },
  );

  // Reuse an existing open Stripe session to avoid duplicate active payment sessions.
  if (existingPayment?.status === "pending" && existingPayment.stripeSessionId) {
    try {
      const existingSession = await stripe.checkout.sessions.retrieve(existingPayment.stripeSessionId);
      if (existingSession.status === "open" && existingSession.url) {
        await respondWithExistingSession(res, order._id, existingPayment, existingSession.url);
        return;
      }
      if (existingSession.status === "complete" && existingSession.payment_status === "paid") {
        throw new HttpError(409, "This order has already been paid.");
      }
    } catch (error) {
      if (error instanceof HttpError) {
        throw error;
      }
      console.error("Could not verify existing Stripe checkout session.", {
        orderId: order._id.toString(),
        sessionId: existingPayment.stripeSessionId,
      });
    }
  }

  const items = await orderItemsCollection().find({ orderId: order._id }).toArray();
  if (items.length === 0) {
    throw new HttpError(400, "Order has no items and cannot be checked out.");
  }

  // Use server-side snapshots only; never accept prices/totals from the client.
  const computedTotal = items.reduce((sum, item) => sum + item.priceSnapshot, 0);
  if (computedTotal !== order.totalAmount) {
    throw new HttpError(400, "Order total is invalid. Please create a new checkout.");
  }

  const now = new Date();
  const paymentId = new ObjectId();
  const frontendBaseUrl = getFrontendBaseUrl();

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: order._id.toString(),
      customer_email: user.email || undefined,
      line_items: items.map((item) => ({
        quantity: 1,
        price_data: {
          currency: "bdt",
          unit_amount: item.priceSnapshot,
          product_data: {
            name: item.productTitleSnapshot,
            metadata: {
              productId: item.productId.toString(),
              sellerId: item.sellerId,
            },
          },
        },
      })),
      metadata: {
        orderId: order._id.toString(),
        buyerId: order.buyerId,
        paymentId: paymentId.toString(),
      },
      success_url: `${frontendBaseUrl}/checkout/success?orderId=${order._id.toString()}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${frontendBaseUrl}/checkout/cancel?orderId=${order._id.toString()}`,
    });
  } catch (error) {
    console.error("Stripe checkout session creation failed:", error);
    throw new HttpError(502, "Failed to create Stripe checkout session.");
  }

  if (!session.id || !session.url) {
    throw new HttpError(502, "Stripe did not return a valid checkout session.");
  }

  const paymentDocument: PaymentDocument = {
    _id: paymentId,
    orderId: order._id,
    buyerId: order.buyerId,
    provider: "stripe",
    stripeSessionId: session.id,
    stripePaymentIntentId: mapSessionPaymentIntentId(session),
    amount: order.totalAmount,
    currency: "BDT",
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  const payments = paymentsCollection();
  const orders = ordersCollection();

  const persist = async (mongoSession?: ClientSession): Promise<void> => {
    await payments.insertOne(
      paymentDocument as OptionalUnlessRequiredId<PaymentDocument>,
      mongoSession ? { session: mongoSession } : {},
    );
    await orders.updateOne(
      { _id: order._id, status: { $in: ["pending", "failed"] } },
      { $set: { stripeSessionId: session.id, status: "pending", updatedAt: now } },
      mongoSession ? { session: mongoSession } : {},
    );
  };

  const mongoSession = getMongoClient().startSession();
  let usedTransaction = false;
  try {
    try {
      await mongoSession.withTransaction(async () => {
        await persist(mongoSession);
      });
      usedTransaction = true;
    } catch (error) {
      if (!isTransactionNotSupported(error)) {
        throw error;
      }
      await persist();
    }
  } catch (error) {
    if (!usedTransaction) {
      try {
        await payments.deleteOne({ _id: paymentId });
        await orders.updateOne(
          { _id: order._id, stripeSessionId: session.id },
          { $unset: { stripeSessionId: "" }, $set: { updatedAt: new Date() } },
        );
      } catch {
        // Ignore rollback errors; surface the original error.
      }
    }

    const mongoError = error as { code?: number };
    if (mongoError.code === 11000) {
      const existing = await payments.findOne({ stripeSessionId: session.id });
      if (existing && existing.orderId.toString() === order._id.toString()) {
        await respondWithExistingSession(res, order._id, existing, session.url);
        return;
      }
    }
    throw error;
  } finally {
    await mongoSession.endSession();
  }

  res.status(201).json({
    success: true,
    message: "Stripe checkout session created.",
    data: {
      orderId: order._id.toString(),
      paymentId: paymentId.toString(),
      stripeSessionId: session.id,
      checkoutUrl: session.url,
    },
  });
}

async function transitionPaymentStatus(
  stripeSessionId: string,
  nextStatus: Extract<PaymentStatus, "succeeded" | "failed">,
  eventId: string,
  paymentIntentId?: string,
): Promise<PaymentDocument | null> {
  await ensureIndexes();

  const now = new Date();
  return paymentsCollection().findOneAndUpdate(
    { stripeSessionId, status: "pending" },
    {
      $set: {
        status: nextStatus,
        lastProcessedEventId: eventId,
        updatedAt: now,
        ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
      },
    },
    { returnDocument: "after" },
  );
}

async function fulfillPaidPayment(
  stripeSessionId: string,
  eventId: string,
  paymentIntentId?: string,
): Promise<void> {
  const claimedPayment = await transitionPaymentStatus(
    stripeSessionId,
    "succeeded",
    eventId,
    paymentIntentId,
  );
  if (!claimedPayment) {
    // Already processed (idempotent) or unknown session.
    return;
  }

  const order = await ordersCollection().findOne({ _id: claimedPayment.orderId });
  if (!order || order.buyerId !== claimedPayment.buyerId) {
    console.error("Paid payment could not be matched to its order.", { stripeSessionId });
    return;
  }

  const items = await orderItemsCollection().find({ orderId: claimedPayment.orderId }).toArray();
  const productIds = items.map((item) => item.productId);
  const now = new Date();

  const orders = ordersCollection();
  const carts = cartsCollection();

  const applyFulfillment = async (mongoSession?: ClientSession): Promise<void> => {
    await orders.updateOne(
      { _id: claimedPayment.orderId, status: { $in: ["pending", "failed"] } },
      { $set: { status: "paid", stripeSessionId, updatedAt: now } },
      mongoSession ? { session: mongoSession } : {},
    );

    if (productIds.length > 0) {
      // Remove only the products purchased in this order; unrelated cart items remain.
      await carts.updateOne(
        { buyerId: claimedPayment.buyerId },
        {
          $pull: { items: { productId: { $in: productIds } } },
          $set: { updatedAt: now },
        },
        mongoSession ? { session: mongoSession } : {},
      );
    }
  };

  const mongoSession = getMongoClient().startSession();
  try {
    try {
      await mongoSession.withTransaction(async () => {
        await applyFulfillment(mongoSession);
      });
    } catch (error) {
      if (!isTransactionNotSupported(error)) {
        throw error;
      }
      await applyFulfillment();
    }
  } finally {
    await mongoSession.endSession();
  }
}

export async function handleStripeWebhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string") {
    throw new HttpError(400, "Missing Stripe signature.");
  }

  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody)) {
    throw new HttpError(400, "Stripe webhook payload must be a raw buffer.");
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret);
  } catch (error) {
    console.error("Stripe webhook signature verification failed:", error instanceof Error ? error.message : "Invalid signature");
    res.status(400).json({ success: false, error: { message: "Invalid Stripe webhook signature." } });
    return;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status === "paid") {
          await fulfillPaidPayment(session.id, event.id, mapSessionPaymentIntentId(session));
        }
        // Unpaid async payments wait for async_payment_succeeded / async_payment_failed.
        break;
      }
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        await fulfillPaidPayment(session.id, event.id, mapSessionPaymentIntentId(session));
        break;
      }
      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const payment = await transitionPaymentStatus(
          session.id,
          "failed",
          event.id,
          mapSessionPaymentIntentId(session),
        );
        if (payment) {
          await ordersCollection().updateOne(
            { _id: payment.orderId, status: "pending" },
            { $set: { status: "failed", updatedAt: new Date() } },
          );
        }
        break;
      }
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const payment = await transitionPaymentStatus(session.id, "failed", event.id);
        if (payment) {
          await ordersCollection().updateOne(
            { _id: payment.orderId, status: "pending" },
            { $set: { status: "failed", updatedAt: new Date() } },
          );
        }
        break;
      }
      default:
        break;
    }
  } catch (error) {
    console.error("Stripe webhook processing failed:", { type: event.type, id: event.id, error });
    throw error;
  }

  res.status(200).json({ received: true });
}
