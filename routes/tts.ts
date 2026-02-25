import express from "express";
import axios from "axios";

const router = express.Router();

function sanitizeTextForTTS(text: string): string {
  if (!text) return "";

  // 1. Remove code blocks
  let sanitized = text.replace(/```[\s\S]*?```/g, "");
  // 2. Remove inline code
  sanitized = sanitized.replace(/`.*?`/g, "");
  // 3. Remove markdown headers, bold, italics, quotes, etc.
  sanitized = sanitized.replace(/[*#_>\[\]()~-]/g, " ");
  // 4. Clean up multiple spaces and empty lines
  sanitized = sanitized.replace(/\s+/g, " ").trim();

  return sanitized;
}

router.post("/stream", async (req, res) => {
  try {
    const { text } = req.body;

    if (!text) {
      return res.status(400).json({ error: "Text is required" });
    }

    const sanitizedText = sanitizeTextForTTS(text);

    if (!sanitizedText) {
      return res
        .status(400)
        .json({ error: "Text goes empty after sanitizing" });
    }

    const pythonTTSUrl = "http://127.0.0.1:7100/tts/stream";

    const response = await axios.post(
      pythonTTSUrl,
      { text: sanitizedText },
      {
        responseType: "stream",
      },
    );

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Transfer-Encoding", "chunked");

    response.data.pipe(res);
  } catch (error: any) {
    console.error("TTS Stream proxy error:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
