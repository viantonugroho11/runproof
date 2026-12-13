import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { evaluateHost } from "../security/network-policy.js";

interface KafkaModule {
  Kafka: new (config: { clientId: string; brokers: string[] }) => {
    producer: () => {
      connect: () => Promise<void>;
      send: (args: { topic: string; messages: Array<{ key?: string; value: string }> }) => Promise<unknown>;
      disconnect: () => Promise<void>;
    };
    consumer: (config: { groupId: string }) => {
      connect: () => Promise<void>;
      subscribe: (args: { topic: string; fromBeginning: boolean }) => Promise<void>;
      run: (args: {
        eachMessage: (payload: { message: { key: Buffer | null; value: Buffer | null } }) => Promise<void>;
      }) => Promise<void>;
      disconnect: () => Promise<void>;
    };
  };
}

async function loadKafka(): Promise<KafkaModule | null> {
  try {
    return (await import("kafkajs" as string)) as unknown as KafkaModule;
  } catch {
    return null;
  }
}

function checkBrokers(sb: ReturnType<typeof getSandbox>, brokers: string[]): string | null {
  for (const b of brokers) {
    const host = b.split(":")[0] ?? b;
    const r = evaluateHost(host, sb.spec.network);
    if (!r.allowed) return r.reason ?? `broker ${b} denied`;
  }
  return null;
}

export const KafkaProduceInputSchema = z.object({
  sandbox_id: z.string(),
  brokers: z.array(z.string()).min(1),
  topic: z.string(),
  messages: z.array(z.object({ key: z.string().optional(), value: z.string() })).min(1),
});

export type KafkaProduceInput = z.infer<typeof KafkaProduceInputSchema>;

export async function kafkaProduce(input: KafkaProduceInput) {
  const sb = getSandbox(input.sandbox_id);
  const denied = checkBrokers(sb, input.brokers);
  if (denied) return { status: "blocked", reason: denied };
  const mod = await loadKafka();
  if (!mod) return { status: "not_run", reason: "kafkajs not installed" };
  const kafka = new mod.Kafka({ clientId: "runproof", brokers: input.brokers });
  const producer = kafka.producer();
  await producer.connect();
  try {
    await producer.send({ topic: input.topic, messages: input.messages });
    return { status: "sent", topic: input.topic, count: input.messages.length };
  } finally {
    await producer.disconnect();
  }
}

export const KafkaConsumeInputSchema = z.object({
  sandbox_id: z.string(),
  brokers: z.array(z.string()).min(1),
  topic: z.string(),
  group_id: z.string().default("runproof"),
  max_messages: z.number().int().positive().default(10),
  timeout_ms: z.number().int().positive().default(10_000),
  from_beginning: z.boolean().default(true),
});

export type KafkaConsumeInput = z.infer<typeof KafkaConsumeInputSchema>;

export async function kafkaConsume(input: KafkaConsumeInput) {
  const sb = getSandbox(input.sandbox_id);
  const denied = checkBrokers(sb, input.brokers);
  if (denied) return { status: "blocked", reason: denied };
  const mod = await loadKafka();
  if (!mod) return { status: "not_run", reason: "kafkajs not installed" };
  const kafka = new mod.Kafka({ clientId: "runproof", brokers: input.brokers });
  const consumer = kafka.consumer({ groupId: input.group_id });
  await consumer.connect();
  const collected: Array<{ key: string | null; value: string | null }> = [];
  try {
    await consumer.subscribe({ topic: input.topic, fromBeginning: input.from_beginning });
    await new Promise<void>((resolve) => {
      const deadline = setTimeout(resolve, input.timeout_ms);
      void consumer.run({
        eachMessage: async ({ message }) => {
          collected.push({
            key: message.key ? message.key.toString() : null,
            value: message.value ? message.value.toString() : null,
          });
          if (collected.length >= input.max_messages) {
            clearTimeout(deadline);
            resolve();
          }
        },
      });
    });
    return { status: "consumed", topic: input.topic, count: collected.length, messages: collected };
  } finally {
    await consumer.disconnect();
  }
}
