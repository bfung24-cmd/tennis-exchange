/**
 * Client for the RapidAPI "Tennis API – ATP WTA ITF" (tennis-api-atp-wta-itf).
 *
 * The free/Basic plan allows 50 requests a day and 4 a second, so every call
 * goes through a budget: requests are spaced out, the plan's remaining quota
 * is read from each response's X-RateLimit-Requests-Remaining header, and the
 * client refuses to spend the last few requests of the day.
 */
import type { ApiFixture, ApiResult, ApiTournament } from "./itf";

export const RAPIDAPI_HOST = "tennis-api-atp-wta-itf.p.rapidapi.com";

export class BudgetExhausted extends Error {
  constructor(remaining: number) {
    super(`Tennis API daily quota nearly used up (${remaining} requests left); waiting for it to reset.`);
  }
}

export interface TennisApi {
  calendar(year: number): Promise<ApiTournament[]>;
  fixtures(date: string): Promise<ApiFixture[]>;
  tournamentResults(tournamentId: number): Promise<ApiResult[]>;
  /** Requests left in the plan's current period, if known. */
  readonly remaining: number | null;
}

interface Page<T> {
  data: T[];
  hasNextPage?: boolean;
}

export class RapidTennisApi implements TennisApi {
  remaining: number | null = null;
  private resetAt = 0;
  private last = 0;

  constructor(
    private readonly key: string,
    private readonly opts: { reserve?: number; maxPages?: number; fetchImpl?: typeof fetch; log?: (msg: string, extra?: object) => void } = {},
  ) {}

  private async get<T>(path: string): Promise<T> {
    const reserve = this.opts.reserve ?? 5;
    if (this.remaining !== null && this.remaining <= reserve && Date.now() < this.resetAt) throw new BudgetExhausted(this.remaining);
    // Stay well under the plan's 4 requests per second.
    const wait = this.last + 400 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();

    const res = await (this.opts.fetchImpl ?? fetch)(`https://${RAPIDAPI_HOST}${path}`, {
      headers: { "X-RapidAPI-Key": this.key, "X-RapidAPI-Host": RAPIDAPI_HOST },
    });
    const left = res.headers.get("x-ratelimit-requests-remaining");
    const reset = res.headers.get("x-ratelimit-requests-reset"); // seconds until the quota resets
    if (left !== null) this.remaining = Number(left);
    if (reset !== null) this.resetAt = Date.now() + Number(reset) * 1000;
    this.opts.log?.("tennis api request", { path, status: res.status, remaining: this.remaining });
    if (!res.ok) throw new Error(`Tennis API ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  private async pages<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= (this.opts.maxPages ?? 5); page++) {
      const sep = path.includes("?") ? "&" : "?";
      const p = await this.get<Page<T>>(page === 1 ? path : `${path}${sep}pageNo=${page}`);
      out.push(...(p.data ?? []));
      if (!p.hasNextPage) break;
    }
    return out;
  }

  calendar(year: number) {
    return this.get<Page<ApiTournament>>(`/tennis/v2/atp/tournament/calendar/${year}`).then((p) => p.data ?? []);
  }

  fixtures(date: string) {
    return this.pages<ApiFixture>(`/tennis/v2/atp/fixtures/${date}`);
  }

  async tournamentResults(tournamentId: number) {
    const r = await this.get<{ data: Record<string, ApiResult[]> }>(`/tennis/v2/atp/tournament/results/${tournamentId}`);
    // Singles only: main draw and qualifying.
    return [...(r.data?.singles ?? []), ...(r.data?.qualifying ?? [])];
  }
}
