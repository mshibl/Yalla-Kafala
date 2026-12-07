"use server";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod/v4";
import { env } from "@/env";

const ImprovedText = z.object({ text: z.string() });

export const improveText = async ({
  text,
  system,
}: {
  text: string;
  system: string;
}) => {
  try {
    const response = await new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
    }).messages.parse({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      system,
      messages: [
        {
          role: "user",
          content: `The following is the text you work with: ${text}`,
        },
      ],
      output_config: { format: zodOutputFormat(ImprovedText) },
    });

    return response.parsed_output?.text ?? null;
  } catch (error) {
    console.error(error);
    return null;
  }
};
