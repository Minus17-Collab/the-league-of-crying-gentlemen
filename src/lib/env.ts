import { z } from "zod";

/**
 * Validated environment for the Supabase clients (audit F-19 / I-08).
 *
 * A missing GitHub Actions variable expands to "" rather than failing. Parsing
 * here makes the build stop with a message naming the variable, instead of a
 * vaguer error from deep inside supabase-js, and replaces the `process.env.X!` non-null
 * assertions AGENTS.md bans.
 *
 * Each NEXT_PUBLIC_* variable is read by its literal name. Next inlines
 * those at build time only for literal `process.env.NEXT_PUBLIC_...`
 * expressions, so never pass `process.env` itself to the schema.
 */

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .string({ required_error: "NEXT_PUBLIC_SUPABASE_URL is not set" })
    .refine((v) => v !== "", 'NEXT_PUBLIC_SUPABASE_URL is empty (a missing Actions variable expands to "")')
    .refine((v) => v === "" || z.string().url().safeParse(v).success, "NEXT_PUBLIC_SUPABASE_URL is not a valid URL"),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string({ required_error: "NEXT_PUBLIC_SUPABASE_ANON_KEY is not set" })
    .min(20, "NEXT_PUBLIC_SUPABASE_ANON_KEY is empty or too short to be a real key"),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => issue.message).join("; ");
}

/** Supabase URL and anon key, validated. Throws a readable error if either is
 * missing or empty. */
export function getPublicEnv(): PublicEnv {
  const result = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!result.success) {
    throw new Error(`Invalid Supabase environment: ${formatIssues(result.error)}`);
  }
  return result.data;
}

const serviceRoleKeySchema = z
  .string({ required_error: "SUPABASE_SERVICE_ROLE_KEY is not set" })
  .min(20, "SUPABASE_SERVICE_ROLE_KEY is empty or too short to be a real key");

/** Server-only service-role key, validated. */
export function getServiceRoleKey(): string {
  const result = serviceRoleKeySchema.safeParse(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!result.success) {
    throw new Error(`Invalid Supabase environment: ${formatIssues(result.error)}`);
  }
  return result.data;
}
