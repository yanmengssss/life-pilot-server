import mongoose from "mongoose";

const Schema = mongoose.Schema;

export const ChatHistorySchema = new Schema({
  user_id: String,
  question: String,
  answer: String,
  chat_id: String,
  role: String,
  content_type: String,
  think: String,
  type: String,
  message_id: String,
  audio_url: String, // New field for voice audio link
  duration: Number, // New field for voice audio duration in seconds
  createdAt: { type: Date, default: Date.now },
});

// 创建 Models
export const ChatHistory = mongoose.model("ChatHistory", ChatHistorySchema);
