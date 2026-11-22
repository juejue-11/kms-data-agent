(() => {
  "use strict";

  const ASR_URL = "ws://10.108.13.254:8000/api/v1/asr/stream";
  const WAKE_URL = "ws://127.0.0.1:9200/wake";
  const API_KEY = "YOUR_API_KEY";

  const HOTWORDS = [
    "焊盘绿油残留", "阻焊", "显影", "孔铜偏薄",
    "沉铜", "电镀", "分层", "起泡", "回流焊",
    "线路开路", "短路", "蚀刻", "PCB", "AOI", "MES"
  ];

  const NO_SPEECH_MS = 8000;
  const MAX_RECORDING_MS = 60000;

  const input = document.getElementById("user-input");
  const send = document.getElementById("send-btn");
  if (!input || !send || document.getElementById("voice-btn")) return;

  const micIcon = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3"/>
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>
    </svg>`;

  const stopIcon = `
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2"/>
    </svg>`;

  const button = document.createElement("button");
  button.id = "voice-btn";
  button.type = "button";
  send.before(button);

  const status = document.createElement("p");
  status.id = "voice-status";
  status.setAttribute("role", "status");
  (input.closest(".input-area") || input).after(status);

  let session = null;
  let wake = null;
  let audio = null;
  let sequence = 0;
  let retryTimer = null;
  let needsInteraction = false;
  let permissionBlocked = false;
  let closed = false;

  function showStatus(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }

  function render() {
    const stage = session?.stage || "idle";
    const recording = stage === "recording";

    button.dataset.state = stage;
    button.disabled =
      stage === "starting" ||
      stage === "stopping" ||
      Boolean(wake && !wake.ready);

    button.innerHTML = recording ? stopIcon : micIcon;
    button.title = recording ? "停止录音" : "手动开始录音";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(recording));
  }

  function writeText(current, draft = "") {
    input.value = current.prefix +
      [...current.sentences.values(), draft].filter(Boolean).join("");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function releaseAudio() {
    const current = audio;
    audio = null;
    if (!current) return;

    if (current.processor) {
      current.processor.onaudioprocess = null;
      current.processor.disconnect();
    }
    current.source?.disconnect();
    current.stream?.getTracks().forEach(track => track.stop());
    void current.context.close().catch(() => { });
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);

    if (closed || permissionBlocked || needsInteraction) return;

    retryTimer = setTimeout(() => {
      if (closed) return;
      if (session) scheduleRetry();
      else void enableWake();
    }, 5000);
  }

  function clearAutoStop(current) {
    clearTimeout(current.noSpeechTimer);
    clearTimeout(current.limitTimer);
    clearTimeout(current.vadTimer);

    const id = current.vadId;
    current.autoStop = false;
    current.vadId = null;

    if (id && wake?.ws?.readyState === WebSocket.OPEN) {
      try {
        wake.ws.send(JSON.stringify({
          action: "vad_stop",
          request_id: id
        }));
      } catch {
        // 仍可通过录音按钮手动停止。
      }
    }
  }

  function disconnectWake(message, retry = true) {
    const current = wake;
    if (session) clearAutoStop(session);
    wake = null;

    if (current) {
      clearTimeout(current.timer);
      current.ws?.close();
    }
    if (!session) releaseAudio();

    render();
    if (message) showStatus(message, true);
    if (retry) scheduleRetry();
  }

  function rearmWake() {
    const current = wake;
    if (!current?.ready || session || closed) return;

    clearTimeout(current.timer);
    current.listening = false;

    try {
      current.ws.send(JSON.stringify({ action: "reset" }));
    } catch {
      disconnectWake("唤醒连接断开，正在等待重新连接。");
      return;
    }

    current.timer = setTimeout(() => {
      if (wake !== current || session || closed) return;

      if (audio?.context.state !== "running") {
        needsInteraction = true;
        showStatus("音频已暂停，请点击页面恢复语音唤醒。");
        return;
      }

      current.listening = true;
      render();

      if (current.showReady) {
        current.showReady = false;
        showStatus("正在等待唤醒，请说“你好，KMS”。");
      }
    }, 2000);
  }

  function finish(current, message, error = false) {
    if (session !== current) return;

    clearAutoStop(current);
    session = null;
    clearTimeout(current.timer);
    current.ws?.close();

    writeText(current);
    input.readOnly = current.readOnly;
    delete document.body.dataset.voiceBusy;

    if (wake?.ready) {
      rearmWake();
    } else if (!wake) {
      releaseAudio();
      scheduleRetry();
    }

    render();
    showStatus(message, error);
  }

  function sendDetectionAudio(samples) {
    const detector = wake;
    if (!detector) return;

    if (
      detector.ws.readyState !== WebSocket.OPEN ||
      detector.ws.bufferedAmount > 128000
    ) {
      disconnectWake("检测连接异常，正在重连；当前录音请手动停止。");
      return;
    }

    const buffer = new ArrayBuffer(samples.length * 4);
    const view = new DataView(buffer);
    samples.forEach((value, index) => {
      view.setFloat32(index * 4, value, true);
    });

    try {
      detector.ws.send(buffer);
    } catch {
      disconnectWake("检测音频发送失败；当前录音请手动停止。");
    }
  }

  function sendSamples(samples) {
    const current = session;

    if (current?.stage === "recording") {
      if (
        current.ws.readyState !== WebSocket.OPEN ||
        current.ws.bufferedAmount > 320000
      ) {
        finish(current, "语音连接异常或发送积压，请重试。", true);
        return;
      }

      const buffer = new ArrayBuffer(samples.length * 2);
      const view = new DataView(buffer);

      samples.forEach((sample, index) => {
        const value = Math.max(-1, Math.min(1, sample));
        view.setInt16(
          index * 2,
          Math.round(value * (value < 0 ? 32768 : 32767)),
          true
        );
      });

      try {
        for (let offset = 0; offset < buffer.byteLength; offset += 6400) {
          current.ws.send(buffer.slice(offset, offset + 6400));
        }
      } catch {
        finish(current, "音频发送失败，请重试。", true);
      }

      if (session === current && current.autoStop) {
        sendDetectionAudio(samples);
      }
      return;
    }

    if (!current && wake?.listening) sendDetectionAudio(samples);
  }

  function ensureAudio() {
    if (audio) return audio.promise;

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return Promise.reject(
        new Error("请通过本机 localhost 页面使用当前语音服务。")
      );
    }

    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext;

    const current = {
      context: new AudioContextClass(),
      stream: null,
      source: null,
      processor: null,
      promise: null
    };

    audio = current;

    // 在用户点击触发此函数时，立即尝试恢复音频。
    // 自动加载时浏览器可能暂不允许恢复，后续会明确提示。
    void current.context.resume().catch(() => { });

    current.promise = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true
          },
          video: false
        });

        if (audio !== current || closed) {
          stream.getTracks().forEach(track => track.stop());
          throw new Error("操作已取消。");
        }

        current.stream = stream;

        if (current.context.state !== "running") {
          const error = new Error("点击页面启用语音唤醒。");
          error.name = "InteractionRequired";
          throw error;
        }

        current.source = current.context.createMediaStreamSource(stream);
        current.processor = current.context.createScriptProcessor(4096, 1, 1);

        let buffered = [];
        let position = 0;
        const ratio = current.context.sampleRate / 16000;

        current.processor.onaudioprocess = event => {
          if (audio !== current) return;

          const channel = event.inputBuffer.getChannelData(0);
          for (let i = 0; i < channel.length; i++) {
            buffered.push(channel[i]);
          }

          const samples = [];

          while (position + 1 < buffered.length) {
            const index = Math.floor(position);
            const fraction = position - index;
            samples.push(
              buffered[index] * (1 - fraction) +
              buffered[index + 1] * fraction
            );
            position += ratio;
          }

          const consumed = Math.min(
            Math.floor(position), buffered.length - 1
          );

          buffered = buffered.slice(consumed);
          position -= consumed;

          if (samples.length) sendSamples(samples);
        };

        current.source.connect(current.processor);
        current.processor.connect(current.context.destination);

        current.context.onstatechange = () => {
          if (audio !== current || closed) return;

          if (current.context.state === "suspended") {
            if (wake) wake.listening = false;
            needsInteraction = true;

            if (session?.stage === "recording") {
              stopRecording("audio-paused");
            } else if (!session) {
              showStatus("音频已暂停，请点击页面恢复语音唤醒。");
            }
          }
        };

        stream.getAudioTracks()[0].addEventListener("ended", () => {
          if (audio !== current) return;

          disconnectWake("麦克风已断开，请检查设备。");

          if (session) {
            finish(session, "麦克风已断开，已保留确定文字。", true);
          }
        });
      } catch (error) {
        if (audio === current) releaseAudio();
        throw error;
      }
    })();

    return current.promise;
  }

  function beginAutoStop(current) {
    if (!wake?.ready) return;

    current.autoStop = true;
    current.heardSpeech = false;
    current.vadId = "voice-" + (++sequence);

    try {
      wake.ws.send(JSON.stringify({
        action: "vad_start",
        request_id: current.vadId
      }));
    } catch {
      clearAutoStop(current);
      return;
    }

    current.vadTimer = setTimeout(() => {
      if (session !== current || !current.autoStop) return;
      clearAutoStop(current);
      showStatus("自动停止检测未就绪，请点击录音按钮手动停止。", true);
    }, 3000);

    current.noSpeechTimer = setTimeout(() => {
      if (
        session === current &&
        current.autoStop &&
        !current.heardSpeech
      ) stopRecording("no-speech");
    }, NO_SPEECH_MS);

    current.limitTimer = setTimeout(() => {
      if (session === current && current.autoStop) stopRecording("limit");
    }, MAX_RECORDING_MS);
  }

  async function startRecording() {
    if (session || closed) return;

    const state = window.PcbClientController?.state;
    let problem = "";

    if (
      input.disabled || state?.activeRequest || state?.loadingSession ||
      state?.creatingSession || state?.deletingSessionId
    ) {
      problem = "请等待当前操作结束后再录音。";
    } else if (
      !API_KEY.trim() ||
      API_KEY === "在这里填写你的语音模型Key" ||
      API_KEY === "YOUR_API_KEY"
    ) {
      problem = "请先在 voice.js 顶部填写有效的 API_KEY。";
    } else if (location.protocol === "https:" && ASR_URL.startsWith("ws:")) {
      problem = "当前接口使用 WS，请通过本机 localhost 页面测试。";
    }

    if (problem) {
      showStatus(problem, true);
      rearmWake();
      return;
    }

    const current = {
      prefix: input.value,
      readOnly: input.readOnly,
      sentences: new Map(),
      stage: "starting",
      ws: null,
      timer: null,
      autoStop: false,
      vadId: null
    };

    session = current;

    if (wake) {
      wake.listening = false;
      clearTimeout(wake.timer);
    }

    input.readOnly = true;
    document.body.dataset.voiceBusy = "true";
    render();
    showStatus("正在连接语音服务，请等待“正在录音”提示……");

    current.timer = setTimeout(() => {
      finish(current, "启动超时，请检查网络、权限和 Key。", true);
    }, 30000);

    try {
      await ensureAudio();
      if (session !== current) return;

      const ws = new WebSocket(ASR_URL);
      current.ws = ws;

      ws.onopen = () => {
        if (session !== current) return;
        try {
          ws.send(JSON.stringify({
            action: "start",
            api_key: API_KEY,
            hotwords: HOTWORDS
          }));
        } catch {
          finish(current, "发送识别请求失败，请重试。", true);
        }
      };

      ws.onerror = () => {
        finish(current, "语音服务连接失败，请检查服务器网络。", true);
      };

      ws.onclose = () => {
        finish(current, "语音连接断开，已保留确定文字。", true);
      };

      ws.onmessage = event => {
        if (session !== current) return;

        try {
          const data = JSON.parse(event.data);

          if (data.type === "error") {
            finish(
              current,
              `${data.code || "识别失败"}：${data.message || ""}`,
              true
            );
            return;
          }

          if (data.type === "started" && current.stage === "starting") {
            clearTimeout(current.timer);
            current.stage = "recording";
            beginAutoStop(current);
            render();

            showStatus(current.autoStop
              ? "正在录音；说完静音约 1.8 秒自动停止，也可点击按钮停止。"
              : "正在录音，请点击录音按钮停止。");
          }

          if (data.type === "transcript") {
            if (data.stable_text || data.unstable_text) {
              current.heardSpeech = true;
              clearTimeout(current.noSpeechTimer);
            }

            if (data.stable_text) {
              if (data.sentence_id == null) throw new Error("缺少句子编号");

              current.sentences.set(
                `${data.task_id || ""}:${data.sentence_id}`,
                data.stable_text
              );
            }

            writeText(current, data.unstable_text || "");

            if (data.is_final) {
              finish(current, wake
                ? "识别完成，可编辑发送；两秒后恢复等待唤醒。"
                : "识别完成，可编辑文字后点击发送。");
            }
          }
        } catch {
          finish(current, "语音返回数据异常，请重试。", true);
        }
      };
    } catch (error) {
      if (error.name === "InteractionRequired") needsInteraction = true;
      if (error.name === "NotAllowedError") permissionBlocked = true;
      finish(current, `无法启动录音：${error.message}`, true);
    }
  }

  function stopRecording(reason = "manual") {
    const current = session;
    if (!current || current.stage !== "recording") return;

    current.stage = "stopping";
    clearAutoStop(current);
    if (!wake) releaseAudio();
    render();

    const messages = {
      "manual": "录音已停止，正在等待最后一句……",
      "silence": "检测到说话结束，正在等待最后一句……",
      "no-speech": "暂未检测到说话，已自动停止，正在结束识别……",
      "limit": "已达到单次 60 秒上限，正在等待最终结果……",
      "audio-paused": "浏览器暂停了音频，正在结束本次录音……"
    };

    showStatus(messages[reason] || messages.manual);

    try {
      current.ws.send(JSON.stringify({ action: "stop" }));
      current.timer = setTimeout(() => {
        finish(current, "等待最终结果超时，已保留确定文字。", true);
      }, 35000);
    } catch {
      finish(current, "停止识别失败，已保留确定文字。", true);
    }
  }

  async function enableWake() {
    if (wake || session || closed) return;

    clearTimeout(retryTimer);

    if (location.protocol === "https:" || !window.isSecureContext) {
      showStatus("当前服务请通过 http://127.0.0.1:9100 打开。", true);
      return;
    }

    const current = {
      ready: false,
      listening: false,
      showReady: true,
      ws: null,
      timer: null
    };

    wake = current;
    render();
    showStatus("正在启用语音唤醒，请允许麦克风权限……");

    current.timer = setTimeout(() => {
      if (wake === current) {
        disconnectWake(
          "启用超时，请确认麦克风权限和唤醒服务，稍后自动重试。"
        );
      }
    }, 30000);

    try {
      await ensureAudio();
      if (wake !== current || closed) return;

      const ws = new WebSocket(WAKE_URL);
      current.ws = ws;

      ws.onmessage = event => {
        if (wake !== current) return;

        try {
          const data = JSON.parse(event.data);
          const recording = session;

          if (
            recording?.autoStop &&
            recording.stage === "recording" &&
            data.request_id === recording.vadId
          ) {
            if (data.type === "vad_ready") {
              clearTimeout(recording.vadTimer);
            }
            if (data.type === "speech_start") {
              recording.heardSpeech = true;
              clearTimeout(recording.noSpeechTimer);
            }
            if (data.type === "speech_end") stopRecording("silence");
          }

          if (data.type === "ready" && !current.ready) {
            clearTimeout(current.timer);
            current.ready = true;
            needsInteraction = false;
            permissionBlocked = false;
            rearmWake();
            showStatus("语音已启用，两秒后可说“你好，KMS”。");
          }

          if (data.type === "wake" && current.listening && !session) {
            current.listening = false;
            void startRecording();
          }

          if (data.type === "error") {
            disconnectWake(
              (data.message || "检测失败。") +
              " 当前录音请手动停止，稍后自动重连。"
            );
          }
        } catch {
          disconnectWake("检测返回异常；当前录音请手动停止。");
        }
      };

      ws.onerror = () => {
        if (wake === current) {
          disconnectWake("检测服务连接失败，请检查启动终端；稍后自动重连。");
        }
      };

      ws.onclose = () => {
        if (wake === current) {
          disconnectWake("检测连接断开；当前录音请手动停止，稍后自动重连。");
        }
      };
    } catch (error) {
      if (wake !== current) return;

      if (error.name === "InteractionRequired") {
        needsInteraction = true;
        disconnectWake("点击页面启用语音唤醒。", false);
      } else if (error.name === "NotAllowedError") {
        permissionBlocked = true;
        disconnectWake(
          "麦克风权限未获允许，请在地址栏的网站权限中允许麦克风，然后刷新页面。",
          false
        );
      } else {
        disconnectWake(`无法启用语音：${error.message}；稍后自动重试。`);
      }
    }
  }

  // 浏览器要求用户操作时，点击页面或按键即可尝试恢复音频。
  function onInteraction(event) {
    if (!event.isTrusted || closed) return;

    if (audio?.context.state === "suspended") {
      void audio.context.resume().then(() => {
        if (closed || audio?.context.state !== "running") return;
        needsInteraction = false;
        if (wake?.ready && !session) rearmWake();
      }).catch(() => { });
    }

    if (needsInteraction && !wake && !session) {
      needsInteraction = false;
      void enableWake();
    }
  }

  document.addEventListener("click", onInteraction, true);
  document.addEventListener("keydown", onInteraction, true);

  button.addEventListener("click", () => {
    if (session) stopRecording();
    else void startRecording();
  });

  document.addEventListener("click", event => {
    if (!session) return;
    if (event.target.closest(
      "#send-btn, #new-session-btn, #session-list, .suggestion-card"
    )) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showStatus("请先结束录音并等待完成，再发送或切换会话。");
    }
  }, true);

  input.addEventListener("keydown", event => {
    if (session && event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  window.addEventListener("pagehide", () => {
    closed = true;
    clearTimeout(retryTimer);
    disconnectWake("", false);
    if (session) finish(session, "录音已取消。");
    releaseAudio();
  });

  // 从浏览器往返缓存恢复时，重新初始化页面及语音资源。
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });

  render();
  void enableWake();
})();