import { createTurnHandler } from "@/server/turnHandler";

// POST handlers are always dynamic; nothing here is cached or prerendered.
export const maxDuration = 300;

const handle = createTurnHandler();

export async function POST(req: Request) {
  return handle(req);
}
