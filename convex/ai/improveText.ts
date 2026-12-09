"use node";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { v } from "convex/values";
import { z } from "zod/v4";
import { action } from "../_generated/server";

/**
 * The admin editors' AI buttons: "Enhance with AI" in the rich-text editor and
 * "Generate description" on a new blog. Runs on Convex so the Anthropic key
 * lives only on the Convex deployment (ANTHROPIC_API_KEY), next to the
 * Facebook sync that uses it too.
 *
 * The prompts stay here rather than coming from the browser, so a signed-in
 * user can only run these two jobs.
 */

const SYSTEM_PROMPTS = {
  fixGrammar: `You are an expert writer. You will be given text and you return it in HTML format with minimal changes. only fix the grammar, punctuation errors and remove extra spaces.`,
  blogDescription: `You are an expert writer. You will be given a blog in English or Arabic. You will need to generate a short description for the blog. The description should be short around 20 words. If the text is in English, the description should be in English. If the text is in Arabic, the description should be in Arabic.

Guidelines:
- Use positive words
- Use hopeful words and focus on the positive side of the blog
- The description should be about the child and the parent
- Only describe the family but not the blog. Don't say "Beautiful blog" for example

A good description should look like this for example:
"The blog of Rasha and Mustafa and their journey to find a new home"`,
} as const;

const ImprovedText = z.object({ text: z.string() });

export const improveText = action({
  args: {
    text: v.string(),
    purpose: v.union(v.literal("fixGrammar"), v.literal("blogDescription")),
  },
  handler: async (ctx, { text, purpose }): Promise<string | null> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Unauthorized: sign in to use the AI editor tools.");
    }

    try {
      const response = await new Anthropic().messages.parse({
        model: "claude-haiku-5-5",
        max_tokens: 16000,
        system: SYSTEM_PROMPTS[purpose],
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
  },
});
