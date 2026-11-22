"use strict";

const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

const root = __dirname;
const services = [
	{
		name: "Agent",
		args: [
			"--import",
			"./packages/coding-agent/src/experimental/source-resolver.ts",
			"--env-file-if-exists=.env",
			"server.js",
		],
	},
	{ name: "KMS wake", args: ["wake-service/agent.cjs"] },
];

const requiredFiles = [
	"server.js",
	"packages/coding-agent/src/experimental/source-resolver.ts",
	"wake-service/agent.cjs",
];

for (const file of requiredFiles) {
	if (!existsSync(path.join(root, file))) {
		console.error(`Missing file: ${file}`);
		process.exit(1);
	}
}

const children = new Set();
let stopping = false;
let forceTimer;

function shutdown(code) {
	if (stopping) return;
	stopping = true;
	process.exitCode = code;
	console.log("\nStopping Agent and KMS wake service...");

	for (const child of children) {
		if (child.exitCode === null && child.signalCode === null) {
			child.kill("SIGTERM");
		}
	}

	forceTimer = setTimeout(() => {
		for (const child of children) {
			if (child.exitCode === null && child.signalCode === null) {
				child.kill("SIGKILL");
			}
		}
	}, 3000);
	forceTimer.unref();
}

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

for (const service of services) {
	console.log(`Starting ${service.name}...`);
	const child = spawn(process.execPath, service.args, {
		cwd: root,
		stdio: "inherit",
		windowsHide: true,
	});
	children.add(child);

	child.on("error", (error) => {
		console.error(`${service.name} failed to start: ${error.message}`);
		shutdown(1);
	});

	child.on("close", (code, signal) => {
		children.delete(child);
		if (!stopping) {
			console.error(`${service.name} stopped (code=${code}, signal=${signal}).`);
			shutdown(code ?? 1);
		}
		if (!children.size) clearTimeout(forceTimer);
	});
}

console.log("Open the Agent page after its startup message: http://127.0.0.1:9100");
console.log("Press Ctrl+C to stop both services.");