/** Client for the Straply real estate data API (140M+ U.S. homes, refreshed daily). https://straply.com/docs */

export const VERSION = "0.1.1";
const DEFAULT_BASE_URL = "https://api.straply.com";

type Params = Record<string, string | number | boolean | undefined | null>;

export interface Address {
  streetAddress: string | null;
  unit?: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
}

/** A home. Search results carry a subset; `properties.get()` returns the full record
 * (priceHistory, taxHistory, estimate, rentEstimate, rental, mlsNumber, ...). */
export interface Property {
  id: string;
  address: Address;
  status: string | null;
  propertyType: string | null;
  listPrice: number | null;
  bedroomsTotal: number | null;
  bathroomsTotal: number | null;
  livingArea: number | null;
  lotSize: number | null;
  yearBuilt: number | null;
  coordinates?: { latitude: number | null; longitude: number | null } | null;
  listingConfirmedAt?: string | null;
  lastSoldPrice?: number | null;
  lastSoldDate?: string | null;
  [key: string]: unknown;
}

export interface SearchResponse {
  meta: { total: number; limit: number; offset: number; hasMore: boolean };
  data: Property[];
}

export interface SearchFilters {
  zipCode?: string;
  city?: string;
  state?: string;
  latitude?: number;
  longitude?: number;
  /** miles */
  radius?: number;
  status?: "forSale" | "pending" | "contingent" | "comingSoon" | "forRent" | "recentlySold" | "offMarket";
  propertyType?: string;
  minPrice?: number;
  maxPrice?: number;
  minBeds?: number;
  maxBeds?: number;
  minBaths?: number;
  minSqft?: number;
  maxSqft?: number;
  minYearBuilt?: number;
  confirmedWithinHours?: number;
  sort?: string;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface ChangeFilters {
  days?: number;
  hours?: number;
  zip?: string;
  state?: string;
  change_type?: string;
  include?: string;
  limit?: number;
  offset?: number;
}

export class StraplyError extends Error {}

export class APIError extends StraplyError {
  constructor(public status: number, public code: string | null, message: string, public body?: unknown) {
    super(`${status} ${code ?? "error"}: ${message}`);
    this.name = "APIError";
  }
}
export class AuthenticationError extends APIError { name = "AuthenticationError"; }
export class NotFoundError extends APIError { name = "NotFoundError"; }
export class RateLimitError extends APIError {
  name = "RateLimitError";
  retryAfter: number | null = null;
}

export interface StraplyOptions {
  /** Defaults to process.env.STRAPLY_API_KEY */
  apiKey?: string;
  baseUrl?: string;
  /** ms, default 30000 */
  timeout?: number;
  /** retries on 429/5xx/network errors, default 2 */
  maxRetries?: number;
  fetch?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const env = (k: string): string | undefined =>
  typeof process !== "undefined" && process.env ? process.env[k] : undefined;

function unwrap<T>(body: any): T {
  return body && typeof body === "object" && Object.keys(body).length === 1 && "data" in body ? body.data : body;
}

export class Straply {
  readonly apiKey?: string;
  readonly baseUrl: string;
  private timeout: number;
  private maxRetries: number;
  private fetchImpl: typeof fetch;

  constructor(opts: StraplyOptions = {}) {
    this.apiKey = opts.apiKey ?? env("STRAPLY_API_KEY");
    this.baseUrl = (opts.baseUrl ?? env("STRAPLY_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.timeout = opts.timeout ?? 30000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** GET a path and return decoded JSON; throws APIError subclasses on failure. */
  async request<T = any>(path: string, params: Params = {}): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": `straply-js/${VERSION}` };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(this.timeout) });
      } catch (e) {
        if (attempt < this.maxRetries) { await sleep(500 * 2 ** (attempt + 1)); continue; }
        throw new StraplyError(`network error calling ${url}: ${(e as Error).message}`);
      }
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < this.maxRetries) {
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Math.min(Number.isFinite(ra) && ra >= 0 && res.headers.has("retry-after") ? ra * 1000 : 500 * 2 ** (attempt + 1), 30000));
        continue;
      }
      const text = await res.text();
      let body: any = undefined;
      try { body = text ? JSON.parse(text) : undefined; } catch { /* non-JSON */ }
      if (res.ok) return body as T;
      const err = body && typeof body.error === "object" ? body.error : null;
      const code: string | null = err?.code ?? null;
      const message: string = err?.message ?? (typeof body?.error === "string" ? body.error : text.slice(0, 300) || res.statusText);
      if (res.status === 401 || res.status === 403) throw new AuthenticationError(res.status, code, message, body);
      if (res.status === 404) throw new NotFoundError(res.status, code, message, body);
      if (res.status === 429) {
        const e = new RateLimitError(res.status, code, message, body);
        const ra = Number(res.headers.get("retry-after"));
        e.retryAfter = Number.isFinite(ra) && res.headers.has("retry-after") ? ra : null;
        throw e;
      }
      throw new APIError(res.status, code, message, body);
    }
  }

  readonly properties = {
    /** Search homes. Needs a location: zipCode, city+state, or latitude+longitude+radius (miles).
     * Market searches (status forSale/pending/contingent/comingSoon/forRent/recentlySold) also accept state alone. */
    search: (filters: SearchFilters): Promise<SearchResponse> =>
      this.request<SearchResponse>("/v1/properties", filters as Params),

    /** Iterate every matching home across pages. */
    searchAll: (filters: SearchFilters, opts: { pageSize?: number; maxResults?: number } = {}): AsyncGenerator<Property> =>
      this.iterate(filters, opts),

    /** Full record for one home by its Straply id (stp_...). */
    get: async (id: string): Promise<Property> =>
      unwrap<Property>(await this.request(`/v1/properties/${encodeURIComponent(id)}`)),

    /** Find a home by street address. Give zipCode, or city + state. */
    lookup: async (q: { streetAddress: string; city?: string; state?: string; zipCode?: string }): Promise<Property> =>
      unwrap<Property>(await this.request("/v1/properties/lookup", q)),
  };

  private async *iterate(filters: SearchFilters, opts: { pageSize?: number; maxResults?: number }): AsyncGenerator<Property> {
    let offset = filters.offset ?? 0;
    let seen = 0;
    const pageSize = opts.pageSize ?? 100;
    while (true) {
      const page: SearchResponse = await this.request<SearchResponse>("/v1/properties", { ...filters, limit: pageSize, offset } as Params);
      for (const row of page.data) {
        yield row;
        if (opts.maxResults !== undefined && ++seen >= opts.maxResults) return;
      }
      if (!page.data.length || !page.meta?.hasMore) return;
      offset += page.data.length;
    }
  }

  readonly markets = {
    /** Market statistics for a 5-digit ZIP code. */
    get: (zipCode: string): Promise<Record<string, any>> => this.request(`/v1/markets/${encodeURIComponent(zipCode)}`),
  };

  readonly changes = {
    /** The daily change feed: new listings, price changes, status changes, sales. */
    list: (filters: ChangeFilters = {}): Promise<{ as_of: string; count: number; changes: Record<string, any>[]; [k: string]: unknown }> =>
      this.request("/golden/changes", filters as Params),
    /** Counts of each change type over the last `days` days. */
    summary: (days = 1): Promise<Record<string, any>> => this.request("/golden/changes/summary", { days }),
  };
}

export default Straply;
