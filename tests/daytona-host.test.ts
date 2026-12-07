import { describe, expect, it } from "vitest";
import {
	dependencyStep,
	edgeEnvironmentLines,
	HOST_DIR,
	HOST_PORT,
	healthCommand,
	hostEnvironment,
	installSteps,
	NODE_VERSION,
	startStep,
	upsertEnv,
	writeFileSteps,
} from "../src/server/adapters/daytona/host-plan";

describe("Daytona host environment", () => {
	it("starts the Docker-free backend on a public port", () => {
		const env = hostEnvironment("public-key", { port: 9000, capacity: 3 });
		expect(env).toContain("WORKSPACE_HOST_PUBLIC_KEY=public-key");
		expect(env).toContain("WORKSPACE_HOST_BACKEND=local");
		expect(env).toContain("WORKSPACE_HOST_LISTEN=0.0.0.0");
		expect(env).toContain("WORKSPACE_HOST_CAPACITY=3");
		expect(env).toContain("PORT=9000");
		expect(env).toContain(`node-${NODE_VERSION}-linux-x64/bin`);
	});

	it("installs git/curl, Node and ripgrep only when missing", () => {
		const steps = installSteps();
		expect(steps.map((step) => step.name)).toEqual([
			"directories",
			"tools",
			"node",
			"ripgrep",
		]);
		expect(steps[1]?.command).toContain("git --version");
		expect(steps[2]?.command).toContain(NODE_VERSION);
		expect(steps[2]?.command).toContain(
			`if [ ! -x /root/.ytimesy/node-${NODE_VERSION}-linux-x64/bin/node ]`,
		);
		expect(steps[3]?.command).toContain("ripgrep-14.1.1");
	});

	it("writes a file in base64 chunks that decode back to the bytes", () => {
		const bytes = new TextEncoder().encode("hello workspace host");
		const steps = writeFileSteps("/root/example.txt", bytes, 8);
		expect(steps[0]?.command).toContain("mkdir -p '/root'");
		const chunks = steps
			.slice(1)
			.map(
				(step) => /printf '%s' '([^']+)' \| base64 -d/.exec(step.command)?.[1],
			)
			.filter((chunk): chunk is string => Boolean(chunk));
		expect(chunks.length).toBeGreaterThan(1);
		expect(Buffer.from(chunks.join(""), "base64").toString()).toBe(
			"hello workspace host",
		);
	});

	it("installs ws beside the host and starts it detached", async () => {
		expect(dependencyStep().command).toContain("npm install");
		const start = startStep();
		expect(start.command).toContain(`setsid nohup`);
		expect(start.command).toContain(`${HOST_DIR}/server.mjs`);
	});

	it("waits for the unsigned 403 that proves the host is up", () => {
		expect(healthCommand()).toContain(`127.0.0.1:${HOST_PORT}/health`);
		expect(healthCommand()).toContain('"403"');
	});
});

describe("edge environment", () => {
	it("names the Daytona URL and keeps the EC2 switches", () => {
		const lines = edgeEnvironmentLines("https://8443-s1.proxy.daytona.work");
		expect(lines).toContain(
			"YTIMESY_DAYTONA_HOST_URL=https://8443-s1.proxy.daytona.work",
		);
		expect(lines).toContain("YTIMESY_EC2_WORKSPACES=1");
		expect(lines).toContain("YTIMESY_EC2_FIRST=1");
		expect(lines).toContain(
			"YTIMESY_EC2_WORKSPACE_HOSTS=https://8443-s1.proxy.daytona.work",
		);
	});
});

describe("upsertEnv", () => {
	it("replaces existing keys, keeps comments and other lines", () => {
		const before = [
			"# my settings",
			"APP_URL=https://old.test",
			"YTIMESY_DAYTONA_HOST_URL=",
			"KEEP=me",
			"",
		].join("\n");
		const after = upsertEnv(before, {
			YTIMESY_DAYTONA_HOST_URL: "https://new.test",
			YTIMESY_EC2_FIRST: "1",
		});
		expect(after).toContain("# my settings");
		expect(after).toContain("APP_URL=https://old.test");
		expect(after).toContain("KEEP=me");
		expect(after).toContain("YTIMESY_DAYTONA_HOST_URL=https://new.test");
		expect(after).toContain("YTIMESY_EC2_FIRST=1");
		expect(after.match(/YTIMESY_DAYTONA_HOST_URL=/g)).toHaveLength(1);
	});

	it("is idempotent", () => {
		const entries = {
			YTIMESY_DAYTONA_HOST_URL: "https://new.test",
			YTIMESY_EC2_FIRST: "1",
		};
		const once = upsertEnv("A=1\n", entries);
		expect(upsertEnv(once, entries)).toBe(once);
	});
});
