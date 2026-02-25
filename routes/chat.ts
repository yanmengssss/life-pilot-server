import express from "express";
import {
  createChatHistory,
  getHistory,
  MessageType,
  saveHistory,
} from "../utils/coze";
import { randomUUID } from "crypto";
import {
  runBuildToDoStream,
  runWhatToDoStream,
  resumeBuildToDoStream,
  runSmartWorkflowStream,
} from "../langgraph";
import { prisma } from "../DB/mysql";
import { ChatHistory } from "../DB/mongo";
import multer from "multer";
import qiniu from "qiniu";
import FormData from "form-data";
import axios from "axios";

const router = express.Router();

// 配置 multer 处理内存上传
const upload = multer({ storage: multer.memoryStorage() });

// 七牛云配置
const accessKey = process.env.QN_AK || "";
const secretKey = process.env.QN_SK || "";
const bucket = process.env.QN_bucketName || "";
const qiniuDomain = "https://cdn.yanmengsss.xyz"; // 假设的测试域名，你可以在后面配置
const mac = new qiniu.auth.digest.Mac(accessKey, secretKey);

const uploadToQiniu = async (
  buffer: Buffer,
  filename: string,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const options = { scope: bucket };
    const putPolicy = new qiniu.rs.PutPolicy(options);
    const uploadToken = putPolicy.uploadToken(mac);
    const config = new qiniu.conf.Config();
    const formUploader = new qiniu.form_up.FormUploader(config);
    const putExtra = new qiniu.form_up.PutExtra();

    // 生成随机唯一文件名
    const key = `audio/${Date.now()}_${filename}`;

    formUploader.put(uploadToken, key, buffer, putExtra, (err, body, info) => {
      if (err) {
        return reject(err);
      }
      if (info.statusCode === 200) {
        // 这里拼接上测试域名或你绑定的域名返回 (如果用户没配置域名可能需要动态获取)
        resolve(`${qiniuDomain}/${body.key}`);
      } else {
        reject(
          new Error(
            `Qiniu upload failed: ${info.statusCode} ${JSON.stringify(body)}`,
          ),
        );
      }
    });
  });
};

router.post("/chat", upload.single("audio"), async (req, res) => {
  try {
    let { user_id, chat_id, context, conversation_name, duration } = req.body;
    context = context || "";

    const audioFile = req.file; // multer 提取上来的音频文件
    let audioUrl = "";

    // 如果有音频文件，则先上传 OSS 和转写
    if (audioFile) {
      try {
        console.log("Uploading audio to Qiniu...");
        // 上传至七牛云
        audioUrl = await uploadToQiniu(
          audioFile.buffer,
          audioFile.originalname || "audio.webm",
        );

        console.log("Transcribing audio via Python ASR...");
        // 转发至 Python ASR 转写
        const formData = new FormData();
        formData.append("file", audioFile.buffer, {
          filename: audioFile.originalname || "audio.webm",
          contentType: audioFile.mimetype || "audio/webm",
        });

        const asrResponse = await axios.post(
          "http://127.0.0.1:7100/asr/transcribe",
          formData,
          {
            headers: {
              ...formData.getHeaders(),
            },
            timeout: 30000,
          },
        );

        if (asrResponse.data?.code === 200 && asrResponse.data?.data?.text) {
          // 将用户的 context 强制替换为识别出的文本
          context = asrResponse.data.data.text;
          console.log("ASR Transcribed Text:", context);
        }
      } catch (err) {
        console.error("Audio processing failed:", err);
        // 这里看需求是否要中断流程，默认我们只是记录错误并退化为无文本提交
        if (!context) {
          return res.status(400).send({
            code: 400,
            message: "Audio processing failed and no text provided",
          });
        }
      }
    }

    console.log("Final context to process:", context);

    let current_chat_id = chat_id;
    let current_conversation_name = conversation_name || context || "新对话";
    const current_chat_history: MessageType[] = await getHistory(
      user_id,
      chat_id,
    );

    if (!chat_id) {
      if (audioFile) current_conversation_name = "语音";

      const chatId = randomUUID();
      const chat = await createChatHistory(
        user_id,
        current_conversation_name,
        chatId,
      );
      current_chat_id = chat.chatId;
      current_conversation_name = chat.title;
    }
    const current_message_id = randomUUID();

    // 保存用户消息
    saveHistory({
      user_id,
      chat_id: current_chat_id,
      question: context,
      role: "user",
      content_type: audioFile ? "audio" : "text",
      audio_url: audioUrl,
      duration: duration ? Number(duration) : undefined,
      type: "question",
      message_id: current_message_id,
    });

    // 设置SSE响应头，确保流式传输
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no"); // 禁用Nginx缓冲

    // 禁用 Nagle 算法，确保数据立即发送（关键！）
    if (req.socket) {
      req.socket.setNoDelay(true);
    }
    // 立即刷新响应头
    res.flushHeaders();

    let finalResponse = "";
    let finalThink = "";
    res.write(
      `data: ${JSON.stringify({
        type: "id",
        node: "start",
        data: {
          content: JSON.stringify({
            current_chat_id,
            current_message_id,
          }),
        },
      })}\n`,
    );
    // 流式调用智能路由工作流
    for await (const event of runSmartWorkflowStream(
      current_chat_id,
      user_id,
      context,
    )) {
      // 使用 SSE 格式发送数据
      const sseData = `data: ${JSON.stringify(event)}\n\n`;
      res.write(sseData);
      // 保存为最终答案
      if (event.type === "response") {
        finalResponse += event.data.content;
      }
      if (event.type === "think") {
        finalThink += event.data.content;
      }
    }
    console.log(finalResponse, finalThink);
    // 保存助手的最终回答
    if (finalResponse) {
      saveHistory({
        user_id,
        chat_id: current_chat_id,
        answer: finalResponse,
        role: "assistant",
        content_type: "text",
        think: finalThink,
        type: "answer",
      });
    }
    res.write(
      `data: ${JSON.stringify({
        type: "done",
        node: "end",
        data: {
          content: "",
        },
      })}\n\n`,
    );
    res.end();
  } catch (error) {
    console.error("Chat error:", error);

    // 检查响应头是否已经发送
    if (!res.headersSent) {
      // 如果还没发送响应头，返回 JSON 错误
      res.status(500).send({
        code: 500,
        message: "Internal Server Error",
        data: null,
      });
    } else {
      // 如果已经开始 SSE 流式传输，发送错误事件
      const errorEvent = {
        type: "error",
        data: {
          message: error instanceof Error ? error.message : "Unknown error",
        },
      };
      res.write(`data: ${JSON.stringify(errorEvent)}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          type: "done",
          node: "end",
          data: {
            content: "",
          },
        })}\n\n`,
      );
      res.end();
    }
  }
});

router.get("/history/list", async (req, res) => {
  const { user_id } = req.query;
  try {
    const history = await prisma.chatHistory.findMany({
      where: {
        userID: user_id as string,
      },
    });
    res.json({
      code: 200,
      data: history,
      message: "success",
    });
  } catch (error) {
    res.json({
      code: 500,
      message: "Internal Server Error",
      data: null,
    });
  }
});

router.get("/history/message", async (req, res) => {
  try {
    const { user_id, chat_id } = req.query;
    if (!user_id || !chat_id) {
      return res.json({
        code: 400,
        message: "Missing query parameters",
        data: null,
      });
    }
    const rawList = await ChatHistory.find(
      {
        user_id: user_id as string,
        chat_id: chat_id as string,
      },
      {
        // 筛选需要的字段 (1 表示包含)
        message_id: 1,
        question: 1,
        answer: 1,
        role: 1,
        content_type: 1,
        think: 1,
        createdAt: 1,
        audio_url: 1,
        duration: 1,
        _id: 0, // 不返回 _id
      },
    ).sort({ createdAt: 1 }); // 按时间正序排列

    const messageList = rawList.map((item: any) => ({
      message_id: item.message_id,
      // 数据库中 content 分散在 question 和 answer 字段
      content: item.question || item.answer || "",
      role: item.role,
      contentType: item.content_type,
      audioUrl: item.audio_url,
      duration: item.duration,
      think: item.think,
      createdAt: item.createdAt,
    }));
    res.json({
      code: 200,
      data: messageList,
      message: "success",
    });
  } catch (error) {
    res.json({
      code: 500,
      message: "Internal Server Error",
      data: null,
    });
  }
});

// 用户判断接口：accept/reject
router.post("/chat/judgment", async (req, res) => {
  try {
    const { thread_id, decision, user_id, chat_id } = req.body;

    if (!thread_id || !decision) {
      return res.status(400).json({
        code: 400,
        message: "Missing thread_id or decision",
        data: null,
      });
    }

    // 设置SSE响应头
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (req.socket) {
      req.socket.setNoDelay(true);
    }
    res.flushHeaders();

    if (decision === "accept") {
      // 用户接受，恢复工作流让其正常结束
      for await (const event of resumeBuildToDoStream(thread_id, "accept")) {
        const sseData = `data: ${JSON.stringify(event)}\n\n`;
        res.write(sseData);
      }

      res.write(
        `data: ${JSON.stringify({
          type: "done",
          node: "end",
          data: { content: "" },
        })}\n\n`,
      );
      res.end();
    } else if (decision === "reject") {
      // 用户拒绝，恢复工作流让 executor 重新执行
      let finalResponse = "";
      let finalThink = "";

      for await (const event of resumeBuildToDoStream(thread_id, "reject")) {
        const sseData = `data: ${JSON.stringify(event)}\n\n`;
        res.write(sseData);

        if (event.type === "response") {
          finalResponse += event.data.content;
        }
        if (event.type === "think") {
          finalThink += event.data.content;
        }
      }

      // reject 后重新生成的结果也保存到历史
      if (finalResponse && user_id && chat_id) {
        saveHistory({
          user_id,
          chat_id,
          answer: finalResponse,
          role: "assistant",
          content_type: "text",
          think: finalThink,
          type: "answer",
        });
      }

      res.write(
        `data: ${JSON.stringify({
          type: "done",
          node: "end",
          data: { content: "" },
        })}\n\n`,
      );
      res.end();
    } else {
      res.write(
        `data: ${JSON.stringify({
          type: "error",
          data: { message: "Invalid decision, must be accept or reject" },
        })}\n\n`,
      );
      res.end();
    }
  } catch (error) {
    console.error("Judgment error:", error);
    if (!res.headersSent) {
      res.status(500).json({
        code: 500,
        message: "Internal Server Error",
        data: null,
      });
    } else {
      res.write(
        `data: ${JSON.stringify({
          type: "error",
          data: {
            message: error instanceof Error ? error.message : "Unknown error",
          },
        })}\n\n`,
      );
      res.end();
    }
  }
});

export default router;
