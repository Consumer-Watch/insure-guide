import { timingSafeEqual } from "node:crypto";

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function isAuthorizedVapiRequest(
  authorizationHeader: string | undefined,
  expectedToken: string | undefined
): boolean {
  if (!authorizationHeader || !expectedToken) return false;
  const prefix = "Bearer ";
  if (!authorizationHeader.startsWith(prefix)) return false;
  return safeEqual(authorizationHeader.slice(prefix.length), expectedToken);
}
