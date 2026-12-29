import { toNextJsHandler } from "better-auth/next-js";
import { authRouteAllowed } from "@/lib/auth-routes";
import { auth } from "@/lib/server";

const handler = toNextJsHandler((req) =>
  authRouteAllowed(req) ? auth.handler(req) : Promise.resolve(new Response(null, { status: 404 })),
);

export const { GET, POST } = handler;
