import Stripe from "stripe";
import { env } from "./env.ts";

export const stripe = new Stripe(env.stripeSecretKey);
