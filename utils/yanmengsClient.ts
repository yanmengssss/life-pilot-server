import { createRagClient } from "yanmengs-rag-package";
import "dotenv/config";

const appKey = process.env.APP_KEY as string;

export const yanmengsClient = createRagClient({
  appKey,
});
