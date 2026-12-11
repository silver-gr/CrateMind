// Keeps sampling the read-only analyser when the main window's page frames are throttled.
setInterval(() => postMessage("tick"), 1000 / 60);

export {};
