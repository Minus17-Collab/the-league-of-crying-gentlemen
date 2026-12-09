import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicEnv, getServiceRoleKey } from "./env";

const URL = "https://abcdefghijklmnop.supabase.co";
const KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getPublicEnv", () => {
  it("returns the URL and anon key when both are set", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", KEY);
    expect(getPublicEnv()).toEqual({ NEXT_PUBLIC_SUPABASE_URL: URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: KEY });
  });

  it('fails loudly on an empty URL, which is what a missing Actions variable becomes ("")', () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", KEY);
    expect(() => getPublicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL is empty/);
    expect(() => getPublicEnv()).not.toThrow(/not a valid URL/);
  });

  it("fails on an empty anon key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(() => getPublicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_ANON_KEY is empty/);
  });

  it("fails on an unset variable", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", KEY);
    expect(() => getPublicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL is not set/);
  });

  it("fails on a URL that isn't a URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "ywkoycbycdhbpwezvdgy");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", KEY);
    expect(() => getPublicEnv()).toThrow(/not a valid URL/);
  });
});

describe("getServiceRoleKey", () => {
  it("returns the key when set", () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", KEY);
    expect(getServiceRoleKey()).toBe(KEY);
  });

  it("fails on an empty key", () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => getServiceRoleKey()).toThrow(/SUPABASE_SERVICE_ROLE_KEY is empty/);
  });
});
