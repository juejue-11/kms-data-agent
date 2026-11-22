"use strict";

const http = require("node:http");
const path = require("node:path");
const { WebSocketServer, WebSocket } = require("ws");
const { KeywordSpotter, Vad } = require("sherpa-onnx-node");

const PORT = 9200;

// 说话结束后，连续静音多少秒自动停止。
const SILENCE_SECONDS = 1.8;

const modelDir = path.resolve(
  __dirname,
  "../wake-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20"
);

const file = name => path.join(modelDir, name);

console.log("正在加载唤醒和人声检测模型……");

const spotter = new KeywordSpotter({
  featConfig: {
    sampleRate: 16000,
    featureDim: 80
  },
  modelConfig: {
    transducer: {
      encoder: file("encoder-epoch-13-avg-2-chunk-16-left-64.onnx"),
      decoder: file("decoder-epoch-13-avg-2-chunk-16-left-64.onnx"),
      joiner: file("joiner-epoch-13-avg-2-chunk-16-left-64.onnx")
    },
    tokens: file("tokens.txt"),
    numThreads: 1,
    provider: "cpu",
    debug: 0
  },
  keywordsFile: file("keywords.txt")
});

const vad = new Vad({
  sileroVad: {
    model: path.resolve(__dirname, "../wake-models/silero_vad.onnx"),
    threshold: 0.5,
    minSpeechDuration: 0.25,
    minSilenceDuration: SILENCE_SECONDS,
    windowSize: 512,
    maxSpeechDuration: 80
  },
  sampleRate: 16000,
  numThreads: 1,
  provider: "cpu",
  debug: false
}, 90);

const server = http.createServer((req, res) => {
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify({ status: "ok" }));
});

const wss = new WebSocketServer({
  server,
  path: "/wake",
  maxPayload: 32768
});

let activeSocket = null;

wss.on("connection", (socket, request) => {
  const origins = [
    "http://127.0.0.1:9100",
    "http://localhost:9100"
  ];

  if (!origins.includes(request.headers.origin)) {
    socket.close(1008, "Origin rejected");
    return;
  }

  if (activeSocket) {
    socket.close(1008, "Only one Agent page is allowed");
    return;
  }

  activeSocket = socket;

  let stream = spotter.createStream();
  let mode = "idle";
  let requestId = null;
  let heardSpeech = false;
  const pending = new Float32Array(512);
  let pendingLength = 0;

  function send(message) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  function resetVad() {
    vad.reset();
    requestId = null;
    heardSpeech = false;
    pendingLength = 0;
  }

  resetVad();

  socket.on("message", (data, isBinary) => {
    try {
      if (!isBinary) {
        const message = JSON.parse(data.toString());

        if (message.action === "reset") {
          resetVad();
          stream = spotter.createStream();
          mode = "wake";
          return;
        }

        if (message.action === "vad_start") {
          if (
            typeof message.request_id !== "string" ||
            !message.request_id.length ||
            message.request_id.length > 80
          ) {
            socket.close(1003, "Invalid request ID");
            return;
          }

          resetVad();
          requestId = message.request_id;
          mode = "vad";

          send({
            type: "vad_ready",
            request_id: requestId
          });
          return;
        }

        if (message.action === "vad_stop") {
          if (message.request_id === requestId) {
            resetVad();
            mode = "idle";
          }
          return;
        }

        socket.close(1003, "Unknown action");
        return;
      }

      if (mode === "idle") return;

      if (!data.length || data.length % 4 !== 0) {
        socket.close(1003, "Expected Float32 audio");
        return;
      }

      const samples = new Float32Array(data.length / 4);

      for (let i = 0; i < samples.length; i++) {
        const value = data.readFloatLE(i * 4);
        if (!Number.isFinite(value)) {
          throw new Error("Invalid audio sample");
        }
        samples[i] = value;
      }

      if (mode === "wake") {
        stream.acceptWaveform({
          sampleRate: 16000,
          samples
        });

        while (spotter.isReady(stream)) {
          spotter.decode(stream);
          const result = spotter.getResult(stream);

          if (result.keyword) {
            mode = "idle";
            console.log("唤醒成功：", result.keyword);
            send({ type: "wake", keyword: result.keyword });
            break;
          }
        }
        return;
      }

      // 人声模型每次处理 512 个采样点。
      let offset = 0;

      while (offset < samples.length && mode === "vad") {
        const count = Math.min(
          512 - pendingLength,
          samples.length - offset
        );

        pending.set(
          samples.subarray(offset, offset + count),
          pendingLength
        );

        pendingLength += count;
        offset += count;

        if (pendingLength < 512) continue;

        pendingLength = 0;
        vad.acceptWaveform(pending);

        if (
          !heardSpeech &&
          (vad.isDetected() || !vad.isEmpty())
        ) {
          heardSpeech = true;
          send({ type: "speech_start", request_id: requestId });
        }

        if (!vad.isEmpty()) {
          while (!vad.isEmpty()) vad.pop();

          // 每次录音只通知一次说话结束。
          mode = "idle";
          console.log("检测到说话结束。");
          send({ type: "speech_end", request_id: requestId });
        }
      }
    } catch (error) {
      console.error("语音检测失败：", error.message);
      send({ type: "error", message: "语音检测失败，请重新开启唤醒。" });
      socket.close(1011);
    }
  });

  socket.on("close", () => {
    if (activeSocket === socket) activeSocket = null;
    stream = null;
    resetVad();
  });

  socket.on("error", error => {
    console.error("连接异常：", error.message);
  });

  send({ type: "ready" });
});

server.on("error", error => {
  console.error("启动失败：", error.message);
  process.exitCode = 1;
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("唤醒与自动停止服务已启动：http://127.0.0.1:9200");
});