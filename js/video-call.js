// --- CRITICAL: Add these missing element and state variables ---

// Side chat elements
const sideChatForm = document.getElementById("side-chat-form");
const sideMessageInput = document.getElementById("side-message-input");
const sideFileInput = document.getElementById("side-file-input");
const fileBtn = document.getElementById("file-btn"); // Correct ID from HTML
const sideChatMessages = document.getElementById("side-chat-messages");
const overlay = document.getElementById("image-overlay");
const enlargedImg = document.getElementById("enlarged-img");
const imageModal = document.getElementById("image-modal");
const modalImage = document.getElementById("modal-image");

// Video call elements
const localVideo = document.querySelector(".local-video video");
const remoteVideo = document.querySelector(".remote-video video");
const startCallBtn = document.getElementById("start-call");
const endCallBtn = document.getElementById("end-call");
const muteAudioBtn = document.getElementById("mute-audio");
const toggleVideoBtn = document.getElementById("toggle-video");
const screenShareBtn = document.getElementById("screen-share"); // <--- CRITICAL FIX: Select existing button
const timerDisplay = document.getElementById("timer");
const localUserLabel = document.getElementById("local-user-label");
const remoteUserLabel = document.getElementById("remote-user-label");

// State Variables
let localStream = null;
let peerConnection = null;
let timerInterval;
let seconds = 0;
let screenStream = null; // State for screen share stream
let screenAudioContext = null; // AudioContext for mixing mic + screen audio
let localStreamPromise = null;
let callHasEnded = false;
let pendingIceCandidates = [];
let fallbackCanvasIntervals = [];
const config = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
  ],
};

// User Role Definition: Check localStorage to set the sender role dynamically
const currentUser = JSON.parse(localStorage.getItem("currentUser"));
const userRole = currentUser
  ? currentUser.role === "student"
    ? "Student"
    : "Mentor"
  : "Guest";

if (localUserLabel) {
  localUserLabel.textContent = "You";
}

if (remoteUserLabel) {
  remoteUserLabel.textContent = userRole === "Student" ? "Mentor" : "Student";
}

const socket =
  window.socket ||
  window.createAppSocket({ auth: { token: localStorage.getItem("token") } });

function ensurePeerConnection() {
  if (peerConnection) return peerConnection;

  peerConnection = new RTCPeerConnection(config);
  peerConnection.onconnectionstatechange = () => {
    if (peerConnection.connectionState === "connected") {
      startTimer();
    }
    if (
      peerConnection.connectionState === "failed" ||
      peerConnection.connectionState === "closed"
    ) {
      remoteVideo.srcObject = null;
    }
  };
  peerConnection.ontrack = (event) => {
    if (event.streams && event.streams[0]) {
      if (remoteVideo.srcObject !== event.streams[0]) {
        remoteVideo.srcObject = event.streams[0];
      }
    } else {
      const stream =
        remoteVideo.srcObject instanceof MediaStream
          ? remoteVideo.srcObject
          : new MediaStream();
      if (!stream.getTracks().includes(event.track)) {
        stream.addTrack(event.track);
      }
      remoteVideo.srcObject = stream;
    }
    remoteVideo.onloadedmetadata = () => {
      remoteVideo.play().catch((err) => {
        console.warn("Remote video playback blocked:", err);
      });
    };
    remoteVideo.play().catch((err) => {
      console.warn("Remote video autoplay deferred:", err);
    });
  };
  peerConnection.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit("iceCandidate", { candidate: event.candidate, room: roomId });
    }
  };
  return peerConnection;
}

async function flushPendingIceCandidates() {
  if (!peerConnection?.remoteDescription) return;
  const candidates = pendingIceCandidates;
  pendingIceCandidates = [];
  for (const candidate of candidates) {
    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.error("Queued ICE candidate error:", err);
    }
  }
}

function syncMediaButtons(stream) {
  if (!stream) return;
  const audioTrack = stream.getAudioTracks()[0];
  if (audioTrack && muteAudioBtn) {
    const isMuted = !audioTrack.enabled || audioTrack._isFallback === true;
    muteAudioBtn.classList.toggle("muted", !audioTrack.enabled);
    const icon = muteAudioBtn.querySelector("i");
    if (icon) {
      icon.className = isMuted ? "fas fa-microphone-slash" : "fas fa-microphone";
    }
    muteAudioBtn.setAttribute(
      "aria-label",
      !audioTrack.enabled ? "Unmute Audio" : "Toggle Mute",
    );
  }
  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack && toggleVideoBtn) {
    const isOff = !videoTrack.enabled || videoTrack._isFallback === true;
    toggleVideoBtn.classList.toggle("muted", !videoTrack.enabled);
    const icon = toggleVideoBtn.querySelector("i");
    if (icon) {
      icon.className = isOff ? "fas fa-video-slash" : "fas fa-video";
    }
    toggleVideoBtn.setAttribute(
      "aria-label",
      !videoTrack.enabled ? "Turn Video On" : "Toggle Video",
    );
  }
}

async function ensureLocalStream() {
  if (localStream) return localStream;
  if (!localStreamPromise) {
    localStreamPromise = acquireLocalMedia()
      .then((stream) => {
        localStream = stream;
        localVideo.srcObject = stream;
        localVideo.play().catch(() => {});
        syncMediaButtons(stream);
        return stream;
      })
      .finally(() => {
        localStreamPromise = null;
      });
  }
  return localStreamPromise;
}

async function addLocalTracks() {
  const stream = await ensureLocalStream();
  const connection = ensurePeerConnection();
  const senders = connection.getSenders();
  stream.getTracks().forEach((track) => {
    if (
      !senders.some(
        (sender) => sender.track === track || sender.track?.kind === track.kind,
      )
    ) {
      connection.addTrack(track, stream);
    }
  });
  return stream;
}

// --- START: Mock Media Stream Fallback ---
function describeMediaError(err) {
  if (!err) return "";
  switch (err.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "Permission Denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No Camera Found";
    case "NotReadableError":
    case "TrackStartError":
      return "Camera In Use";
    case "OverconstrainedError":
      return "Unsupported Camera";
    case "SecurityError":
      return "Blocked (HTTPS Required)";
    default:
      return err.name || "";
  }
}

function createFallbackVideoTrack(label = "Camera Offline", detail = "") {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");

  let angle = 0;
  const intervalId = setInterval(() => {
    if (!ctx) return;
    const gradient = ctx.createLinearGradient(0, 0, 640, 480);
    gradient.addColorStop(0, "#1e3c72");
    gradient.addColorStop(1, "#2a5298");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 640, 480);

    angle += 0.05;
    const pulse = 10 + Math.sin(angle) * 3;

    ctx.beginPath();
    ctx.arc(320, 220, 50 + pulse, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.15)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(320, 220, 40, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, 320, 315);

    if (detail) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      ctx.font = "18px sans-serif";
      ctx.fillText(detail, 320, 350);
    }
  }, 50);

  fallbackCanvasIntervals.push(intervalId);
  const videoStream = canvas.captureStream(30);
  const videoTrack = videoStream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack._isFallback = true;
    const origStop = videoTrack.stop.bind(videoTrack);
    videoTrack.stop = () => {
      clearInterval(intervalId);
      origStop();
    };
  }
  return videoTrack || null;
}

function createSilentAudioTrack() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctxAudio = new AudioCtx();
    const osc = ctxAudio.createOscillator();
    const gain = ctxAudio.createGain();
    gain.gain.value = 0;
    const dst = ctxAudio.createMediaStreamDestination();
    osc.connect(gain);
    gain.connect(dst);
    osc.start();
    const track = dst.stream.getAudioTracks()[0] || null;
    if (track) {
      track._isFallback = true;
      const origStop = track.stop.bind(track);
      track.stop = () => {
        ctxAudio.close().catch(() => {});
        origStop();
      };
    }
    return track;
  } catch (e) {
    console.error("Audio fallback error:", e);
    return null;
  }
}

function getMockUserMedia(detail = "") {
  console.log("Generating mock media stream fallback...", detail);
  const tracks = [];
  const videoTrack = createFallbackVideoTrack("Camera Offline", detail);
  const audioTrack = createSilentAudioTrack();
  if (videoTrack) tracks.push(videoTrack);
  if (audioTrack) tracks.push(audioTrack);

  return new MediaStream(tracks);
}

async function acquireLocalMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.warn("mediaDevices.getUserMedia unavailable, using fallback stream.");
    return getMockUserMedia("Browser blocked media API");
  }

  let lastErr = null;

  // 1a. Try camera (prefer front camera on mobile) + mic with echo cancellation
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch (err) {
    lastErr = err;
    console.warn("Preferred camera + mic request failed, retrying generic:", err);
  }

  // 1b. Retry generic constraints (some devices reject facingMode/audio options)
  try {
    return await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (err) {
    lastErr = err;
    console.warn("Camera + mic request failed, trying audio-only:", err);
  }

  // 2. Try microphone only (keeps voice working if camera is busy/missing/denied)
  try {
    const audioStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
    const tracks = [...audioStream.getAudioTracks()];
    const detail = describeMediaError(lastErr);
    const fallbackVideo = createFallbackVideoTrack(
      "Camera Offline",
      detail ? `${detail} • Mic On` : "Mic On",
    );
    if (fallbackVideo) tracks.push(fallbackVideo);
    return new MediaStream(tracks);
  } catch (err) {
    console.warn("Audio-only request failed, trying video-only:", err);
  }

  // 3. Try camera only (keeps video working if mic is busy/missing/denied)
  try {
    const videoStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const tracks = [...videoStream.getVideoTracks()];
    const fallbackAudio = createSilentAudioTrack();
    if (fallbackAudio) tracks.push(fallbackAudio);
    return new MediaStream(tracks);
  } catch (err) {
    lastErr = err;
    console.warn("Video-only request failed, falling back to full mock stream:", err);
  }

  // 4. Last resort: mock canvas + silent audio with visible error reason
  const detail = describeMediaError(lastErr);
  return getMockUserMedia(detail ? `${detail} • Mic Off` : "Mic Off");
}
// --- END: Mock Media Stream Fallback ---
if (!window.socket) {
  window.socket = socket;
  if (currentUser) socket.emit("joinChat");
}

// --- START: REFINED ROOM ID LOGIC ---
// Get the room ID from the URL parameters (e.g., ?room=xyz789)
const urlParams = new URLSearchParams(window.location.search);
let roomId = urlParams.get("room");

// If no room ID is in the URL, generate one and redirect to it
if (!roomId) {
  window.location.href = currentUser?.role === "mentor" ? "mentor-profile.html" : "student-profile.html";
}

// --- START: CORRECTED SIDE CHAT SEND MESSAGE/FILE ---
function enlargeImage(src) {
  const overlay = document.getElementById("image-overlay");
  const enlargedImg = document.getElementById("enlarged-img");
  if (overlay && enlargedImg) {
    enlargedImg.src = src;
    overlay.style.display = "flex";
  }
}

// --- START: Time Utility Function ---
function formatTime(date) {
  let hours = date.getHours();
  let minutes = date.getMinutes();
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  hours = hours ? hours : 12; // the hour '0' should be '12'
  minutes = minutes < 10 ? "0" + minutes : minutes;
  return `${hours}:${minutes} ${ampm}`;
}
// --- END: Time Utility Function ---

// console.log("Joining Room:", roomId);

fileBtn.addEventListener("click", () => sideFileInput.click());

function joinCallRoom() {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    socket.emit("joinRoom", roomId, (response) => {
      done(response || { ok: true });
    });
    // Fallback in case the server does not send an acknowledgement
    setTimeout(() => done({ ok: true }), 4000);
  });
}

const joinRoomPromise = joinCallRoom();

// If redirected via Accept Call, join room FIRST, then accept and prepare media
const autoJoin = urlParams.get("autoJoin");
if (autoJoin === "true" && currentUser) {
  joinRoomPromise.then(async (result) => {
    if (result && result.ok === false) return;
    try {
      await addLocalTracks();
    } catch (err) {
      console.error("Failed to initialize incoming call media:", err);
    }
    socket.emit("callResponse", {
      callerId: urlParams.get("callerId"),
      accepted: true,
      roomId,
    });
  });
}

sideChatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = sideMessageInput.value.trim();
  const file = sideFileInput.files[0];

  if (!message && !file) return;

  // FIX: Use the dynamically defined userRole
  const sender = userRole;

  // Data structure to be sent to server and appended locally
  const messageData = {
    room: roomId,
    message,
    sender,
    isFile: false,
    fileName: "",
    fileType: "",
    fileData: "",
  };

  if (file) {
    const reader = new FileReader();
    reader.onload = () => {
      // Update messageData with file details
      messageData.isFile = true;
      messageData.fileName = file.name;
      messageData.fileType = file.type;
      messageData.fileData = reader.result;

      // 1. Instantly display the message on the sender's screen
      appendMessage(messageData);

      // 2. Send to server for the other user
      socket.emit("sendMessage", messageData);

      sideFileInput.value = null; // Reset file input
    };
    reader.readAsDataURL(file);
  } else {
    // 1. Instantly display the message on the sender's screen
    appendMessage(messageData);

    // 2. Send to server for the other user
    socket.emit("sendMessage", messageData);
  }

  sideMessageInput.value = "";
});
// --- END: CORRECTED SIDE CHAT SEND MESSAGE/FILE ---

// Screen share control
// Screen share control logic
async function createMixedAudioTrack(micTrack, screenAudioTrack) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume().catch(() => {});
  }
  const destination = audioCtx.createMediaStreamDestination();
  if (micTrack && micTrack.readyState === "live") {
    const micSource = audioCtx.createMediaStreamSource(new MediaStream([micTrack]));
    micSource.connect(destination);
  }
  if (screenAudioTrack && screenAudioTrack.readyState === "live") {
    const screenSource = audioCtx.createMediaStreamSource(
      new MediaStream([screenAudioTrack]),
    );
    screenSource.connect(destination);
  }
  return { audioCtx, mixedTrack: destination.stream.getAudioTracks()[0] || null };
}

screenShareBtn.addEventListener("click", async () => {
  // Safe way to get icon
  const icon = screenShareBtn?.querySelector("i");

  try {
    if (!screenStream) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        alert("Screen sharing is not supported on this browser/device.");
        return;
      }
      if (!peerConnection) {
        alert("Please start and connect the call before sharing your screen.");
        return;
      }

      let displayStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch (err) {
        if (err.name === "NotAllowedError" || err.name === "AbortError") {
          throw err;
        }
        console.warn("Screen share with audio failed, retrying video-only:", err);
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      }
      const screenTrack = displayStream.getVideoTracks()[0];
      const screenAudioTrack = displayStream.getAudioTracks()[0] || null;
      const videoSender = peerConnection
        .getSenders()
        .find((sender) => sender.track?.kind === "video");
      if (!screenTrack || !videoSender) {
        displayStream.getTracks().forEach((track) => track.stop());
        alert("The video connection is not ready for screen sharing.");
        return;
      }

      try {
        await videoSender.replaceTrack(screenTrack);
      } catch (err) {
        displayStream.getTracks().forEach((track) => track.stop());
        throw err;
      }

      // Mix microphone audio + screen share audio into the existing audio sender
      if (screenAudioTrack) {
        const audioSender = peerConnection
          .getSenders()
          .find((sender) => sender.track?.kind === "audio");
        if (audioSender) {
          try {
            const micTrack = localStream?.getAudioTracks()[0] || null;
            const { audioCtx, mixedTrack } = await createMixedAudioTrack(
              micTrack,
              screenAudioTrack,
            );
            if (mixedTrack) {
              await audioSender.replaceTrack(mixedTrack);
              screenAudioContext = audioCtx;
            } else {
              audioCtx.close().catch(() => {});
            }
          } catch (audioErr) {
            console.warn("Could not mix screen share audio:", audioErr);
          }
        }
      }

      screenStream = displayStream;
      localVideo.srcObject = displayStream;

      if (icon) icon.className = "fas fa-stop-circle";
      screenShareBtn.classList.add("sharing");

      screenTrack.onended = () => {
        stopScreenShare().catch((err) => {
          console.error("Failed to stop screen sharing:", err);
        });
      };
    } else {
      await stopScreenShare();
    }
  } catch (err) {
    console.error("Screen share error:", err);
    if (err.name !== "NotAllowedError" && err.name !== "AbortError") {
      alert("Screen sharing failed: " + (err.message || err.name));
    }
  }
});

async function stopScreenShare() {
  if (!screenStream) return;

  const activeScreenStream = screenStream;
  screenStream = null;

  if (peerConnection && localStream) {
    const videoTrack = localStream.getVideoTracks()[0];
    const videoSender = peerConnection
      .getSenders()
      .find((candidate) => candidate.track?.kind === "video");
    if (videoSender && videoTrack) await videoSender.replaceTrack(videoTrack);

    if (screenAudioContext) {
      const audioTrack = localStream.getAudioTracks()[0];
      const audioSender = peerConnection
        .getSenders()
        .find((candidate) => candidate.track?.kind === "audio");
      if (audioSender && audioTrack) {
        await audioSender.replaceTrack(audioTrack);
      }
      screenAudioContext.close().catch(() => {});
      screenAudioContext = null;
    }

    localVideo.srcObject = localStream;
  } else if (screenAudioContext) {
    screenAudioContext.close().catch(() => {});
    screenAudioContext = null;
  }
  activeScreenStream.getTracks().forEach((track) => track.stop());

  // UI Reset
  const icon = screenShareBtn?.querySelector("i");
  if (icon) icon.className = "fas fa-desktop";
  screenShareBtn.classList.remove("sharing");
}
// Video call control
startCallBtn.addEventListener("click", async () => {
  startCallBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
  const result = await joinRoomPromise;
  if (result && result.ok === false) {
    startCallBtn.innerHTML = '<i class="fas fa-phone"></i>';
    return;
  }
  socket.emit("initiateCall", {
    roomId,
    receiverId: urlParams.get("receiverId") || null
  });
});

socket.on("callFailed", (data) => {
  startCallBtn.innerHTML = '<i class="fas fa-phone"></i>';
  alert("Call Failed: " + data.reason);
});

socket.on("callResponse", async ({ accepted }) => {
  startCallBtn.innerHTML = '<i class="fas fa-phone"></i>';
  if (accepted) {
    await startWebRTC();
  } else {
    alert("The user declined your call.");
  }
});

function startTimer() {
  seconds = 0;
  timerDisplay.textContent = "00:00";
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    seconds++;
    const mins = String(Math.floor(seconds / 60)).padStart(2, "0");
    const secs = String(seconds % 60).padStart(2, "0");
    timerDisplay.textContent = `${mins}:${secs}`;
  }, 1000);
}

if (urlParams.get("autoStart") === "true") {
  joinRoomPromise.then((result) => {
    if (result && result.ok === false) return;
    startCallBtn.click();
  });
}

async function startWebRTC() {
  try {
    await addLocalTracks();

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    socket.emit("videoOffer", { offer, room: roomId });
  } catch (err) {
    console.error("Media error:", err);
  }
}

endCallBtn.addEventListener("click", () => {
  if (callHasEnded) return;
  endCallBtn.disabled = true;
  const totalDuration = Math.ceil(seconds / 60); // minutes
  socket.emit("endCall", { roomId, duration: totalDuration });
});

// Corrected Mute Audio Logic
muteAudioBtn.addEventListener("click", () => {
  if (!localStream) return;
  const audioTrack = localStream.getAudioTracks()[0];
  if (!audioTrack) return;
  audioTrack.enabled = !audioTrack.enabled;

  // UI Update
  const icon = muteAudioBtn.querySelector("i");
  const isMuted = !audioTrack.enabled;

  muteAudioBtn.classList.toggle("muted", isMuted);
  icon.className = isMuted ? "fas fa-microphone-slash" : "fas fa-microphone";
  muteAudioBtn.setAttribute(
    "aria-label",
    isMuted ? "Unmute Audio" : "Toggle Mute",
  );
});

// Corrected Toggle Video Logic
toggleVideoBtn.addEventListener("click", () => {
  if (!localStream) return;
  const videoTrack = localStream.getVideoTracks()[0];
  if (!videoTrack) return;
  videoTrack.enabled = !videoTrack.enabled;

  // UI Update
  const icon = toggleVideoBtn.querySelector("i");
  const isVideoOff = !videoTrack.enabled;

  toggleVideoBtn.classList.toggle("muted", isVideoOff);
  icon.className = isVideoOff ? "fas fa-video-slash" : "fas fa-video";
  toggleVideoBtn.setAttribute(
    "aria-label",
    isVideoOff ? "Turn Video On" : "Toggle Video",
  );
});

// --- WebRTC Signaling Listeners ---
socket.on("videoOffer", async ({ offer }) => {
  try {
    await addLocalTracks();

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    await flushPendingIceCandidates();

    const answer = await peerConnection.createAnswer();

    await peerConnection.setLocalDescription(answer);

    socket.emit("videoAnswer", {
      answer,
      room: roomId,
    });
  } catch (err) {
    console.error("Error handling video offer:", err);
  }
});

socket.on("videoAnswer", async ({ answer }) => {
  try {
    if (!peerConnection) return;
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
    await flushPendingIceCandidates();
  } catch (err) {
    console.error("Error handling video answer:", err);
  }
});

socket.on("iceCandidate", async ({ candidate }) => {
  if (!candidate) return;
  try {
    if (peerConnection?.remoteDescription) {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } else {
      pendingIceCandidates.push(candidate);
    }
  } catch (err) {
    console.error("ICE candidate error:", err);
  }
});

// --- START: SIDE CHAT RECEIVE MESSAGE/FILE (CONSOLIDATED & CLEANED) ---
function appendMessage({
  message,
  sender,
  isFile,
  fileName,
  fileType,
  fileData,
}) {
  const isSent = sender === userRole;
  const msgEl = document.createElement("div");
  msgEl.classList.add("message", isSent ? "sent" : "received");
  const currentTime = formatTime(new Date());

  let contentHTML = "";

  if (isFile && fileData) {
    const fileText = message ? `<p>${message}</p>` : "";

    if (fileType.startsWith("image/")) {
      // FIX: Ensure the <div> is opened before the <img>
      contentHTML = `
                <div class="message-content">
                    <p class="file-info"><strong>${fileName}</strong></p>
                    ${fileText}
                   <img 
  src="${fileData}" 
  class="chat-image"
  alt="${fileName}"
/>

                </div>
            `;
    } else {
      contentHTML = `
                <div class="message-content">
                    <p class="file-info">File: <strong>${fileName}</strong></p>
                    ${fileText}
                    <a href="${fileData}" download="${fileName}" class="btn secondary small-btn">Download File</a>
                </div>
            `;
    }
  } else {
    contentHTML = `<div class="message-content"><p>${message}</p></div>`;
  }

  msgEl.innerHTML = `
        <span class="sender-name">${isSent ? "You" : sender}:</span>
        ${contentHTML}
        <span class="time">${currentTime}</span>
    `;

  sideChatMessages.appendChild(msgEl);
  sideChatMessages.scrollTop = sideChatMessages.scrollHeight;
}

// --- START: SIDE CHAT RECEIVE MESSAGE/FILE (CORRECTED) ---
// Socket listener for receiving messages (Call the dedicated function)
socket.on("receiveMessage", (data) => {
  // Pass the received data object directly to your existing rendering function
  appendMessage(data);
});
// --- END: SIDE CHAT RECEIVE MESSAGE/FILE (CORRECTED) ---

// video-call.js

// Listen for when the other user disconnects
socket.on("peerDisconnected", () => {
  console.log("Peer disconnected");
  // Normal end calls are finalized by callEnded, so the database update cannot
  // race the review request. This remains a fallback for an abrupt disconnect.
  setTimeout(() => {
    if (!callHasEnded) handleCallEnd(false);
  }, 400);
});

socket.on("callEnded", ({ roomId: endedRoom, completed }) => {
  if (endedRoom === roomId) handleCallEnd(completed);
});

function isValidObjectId(id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
}

// --- Unified Call End & Review Modal Trigger Logic ---
function handleCallEnd(sessionCompleted = false) {
  if (callHasEnded) return;
  callHasEnded = true;
  pendingIceCandidates = [];
  fallbackCanvasIntervals.forEach((id) => clearInterval(id));
  fallbackCanvasIntervals = [];
  if (screenAudioContext) {
    screenAudioContext.close().catch(() => {});
    screenAudioContext = null;
  }
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((track) => track.stop());
    screenStream = null;
  }
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  clearInterval(timerInterval);
  timerDisplay.textContent = "00:00";

  // Check user role to determine next action
  if (currentUser && currentUser.role === "student" && sessionCompleted && isValidObjectId(roomId)) {
    // Show the review modal to the student
    showVideoReviewModal();
  } else {
    // Mentors are redirected directly back to their dashboard
    alert("The call has ended.");
    if (currentUser && currentUser.role === "mentor") {
      window.location.href = "mentor-profile.html";
    } else {
      window.location.href = "student-profile.html";
    }
  }
}

// Review Modal Elements
const videoReviewModal = document.getElementById("video-review-modal");
const videoReviewForm = document.getElementById("video-review-form");
const reviewTextarea = document.getElementById("review-textarea");
const reviewWordCounter = document.getElementById("review-word-counter");
const reviewMessage = document.getElementById("review-message");
const cancelReviewBtn = document.getElementById("cancel-review-btn");
const submitReviewBtn = document.getElementById("submit-review-btn");
const starRatingInput = document.getElementById("star-rating-input");

let selectedRating = 0;

function highlightStars(count) {
  if (!starRatingInput) return;
  starRatingInput.querySelectorAll(".star-btn").forEach((star) => {
    const val = Number(star.dataset.value);
    const isSelected = val <= count;
    star.classList.toggle("active", isSelected);
    star.textContent = isSelected ? "★" : "☆";
    star.setAttribute("aria-checked", String(val === count));
  });
}

if (starRatingInput) {
  const stars = starRatingInput.querySelectorAll(".star-btn");
  stars.forEach((star) => {
    star.addEventListener("mouseover", () => {
      const val = Number(star.dataset.value);
      highlightStars(val);
    });
    star.addEventListener("mouseout", () => {
      highlightStars(selectedRating);
    });
    star.addEventListener("click", () => {
      selectedRating = Number(star.dataset.value);
      highlightStars(selectedRating);
      checkFormValidity();
    });

    star.addEventListener("keydown", (event) => {
      const currentIndex = Number(star.dataset.value) - 1;
      let nextIndex = null;
      if (event.key === "ArrowRight" || event.key === "ArrowUp") nextIndex = Math.min(currentIndex + 1, stars.length - 1);
      if (event.key === "ArrowLeft" || event.key === "ArrowDown") nextIndex = Math.max(currentIndex - 1, 0);
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = stars.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      selectedRating = Number(stars[nextIndex].dataset.value);
      highlightStars(selectedRating);
      checkFormValidity();
      stars[nextIndex].focus();
    });
  });

}

if (reviewTextarea) {
  reviewTextarea.addEventListener("input", () => {
    const text = reviewTextarea.value.trim();
    const words = text ? text.split(/\s+/).filter((w) => w.length > 0) : [];
    const wordCount = words.length;

    reviewWordCounter.textContent = `Words: ${wordCount}/200`;

    const counterContainer = reviewWordCounter.parentElement;
    if (wordCount > 200) {
      counterContainer.classList.add("warning");
    } else {
      counterContainer.classList.remove("warning");
    }
    checkFormValidity();
  });
}

function checkFormValidity() {
  if (!reviewTextarea || !submitReviewBtn) return;
  const text = reviewTextarea.value.trim();
  const words = text ? text.split(/\s+/).filter((w) => w.length > 0) : [];
  const isValidWordCount = words.length > 0 && words.length <= 200;
  const isRatingSelected = selectedRating >= 1 && selectedRating <= 5;

  submitReviewBtn.disabled = !(isValidWordCount && isRatingSelected);
}

function showVideoReviewModal() {
  if (videoReviewModal) {
    selectedRating = 0;
    highlightStars(0);
    reviewTextarea.value = "";
    reviewWordCounter.textContent = "Words: 0/200";
    reviewWordCounter.parentElement.classList.remove("warning");
    reviewMessage.style.display = "none";
    submitReviewBtn.disabled = true;

    videoReviewModal.style.display = "flex";
  }
}

if (cancelReviewBtn) {
  cancelReviewBtn.addEventListener("click", () => {
    videoReviewModal.style.display = "none";
    window.location.href = "student-profile.html";
  });
}

if (videoReviewForm) {
  videoReviewForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    if (selectedRating < 1 || selectedRating > 5) {
      showReviewMsg("Please select a rating.", "error");
      return;
    }

    const text = reviewTextarea.value.trim();
    const words = text ? text.split(/\s+/).filter((w) => w.length > 0) : [];
    if (words.length === 0) {
      showReviewMsg("Please write a review before submitting.", "error");
      return;
    }
    if (words.length > 200) {
      showReviewMsg("Review exceeds the 200-word limit.", "error");
      return;
    }

    submitReviewBtn.disabled = true;
    showReviewMsg("Submitting review...", "success");

    try {
      const token = localStorage.getItem("token");
      const res = await apiFetch("/api/reviews", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          bookingId: roomId,
          rating: selectedRating,
          reviewText: text,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        showReviewMsg("Review submitted successfully! Redirecting...", "success");
        setTimeout(() => {
          videoReviewModal.style.display = "none";
          window.location.href = "student-profile.html";
        }, 2000);
      } else {
        showReviewMsg(data.message || "Failed to submit review.", "error");
        submitReviewBtn.disabled = false;
      }
    } catch (err) {
      console.error(err);
      showReviewMsg("An error occurred. Please try again.", "error");
      submitReviewBtn.disabled = false;
    }
  });

  function showReviewMsg(msg, type) {
    reviewMessage.textContent = msg;
    reviewMessage.className = `review-message-box ${type}`;
    reviewMessage.style.display = "block";
  }
}

// ===============================
// IMAGE PREVIEW LOGIC
// ===============================
sideChatMessages.addEventListener("click", (e) => {
  if (e.target.classList.contains("chat-image")) {
    modalImage.src = e.target.src;
    imageModal.classList.remove("hidden");
  }
});

imageModal.addEventListener("click", () => {
  imageModal.classList.add("hidden");
  modalImage.src = "";
});

const homeLink = document.getElementById("home-link");

if (homeLink) {
  homeLink.addEventListener("click", (e) => {
    e.preventDefault();

    const currentUser = JSON.parse(localStorage.getItem("currentUser"));

    if (!currentUser) {
      window.location.href = "login.html";
      return;
    }

    if (currentUser.role === "student") {
      window.location.href = "student-profile.html";
    } else if (currentUser.role === "mentor") {
      window.location.href = "mentor-profile.html";
    } else {
      window.location.href = "index.html";
    }
  });
}
