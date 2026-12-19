import type { NextRequest } from "next/server";
import { authenticatedRequest, boundedBody, jsonResponse, safeError } from "../../../lib/http";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const { cloudAiSettings, context } = await authenticatedRequest(request);
    return jsonResponse({ settings: await cloudAiSettings.view(context) });
  } catch (error) {
    return safeError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { cloudAiSettings, context, requestId } = await authenticatedRequest(request, true);
    const settings = await cloudAiSettings.command(
      context,
      await boundedBody(request, 12_000),
      requestId,
    );
    return jsonResponse({ settings, requestId });
  } catch (error) {
    return safeError(error);
  }
}
