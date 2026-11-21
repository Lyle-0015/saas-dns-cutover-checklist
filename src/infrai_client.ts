export type InfraiEnvelope<T> = {
  ok: boolean;
  data?: T;
  error?: { code?: string; message?: string; details?: unknown };
  metadata?: unknown;
};

export class InfraiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details: unknown) {
    super(message);
    this.name = "InfraiError";
    this.status = status;
    this.details = details;
  }
}

type RequestOptions = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
};

type DomainGetResponse = {
  zone_id: string;
  domain?: string;
};

type DomainAddResponse = {
  zone_id: string;
  domain?: string;
};

type RecordShape = {
  record_id?: string;
  zone_id?: string;
  record_type?: string;
  name?: string;
  content?: string;
  ttl?: number;
  proxied?: boolean;
  priority?: number;
  metadata?: unknown;
};

type RecordListResponse = {
  records?: RecordShape[];
} | RecordShape[];

type RecordUpsertResponse = RecordShape;

export class InfraiClient {
  baseUrl: string;
  apiKey: string;
  fetchImpl: typeof fetch;

  constructor(apiKey: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = "https://api.infrai.cc/v1";
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async request<T>(options: RequestOptions): Promise<T> {
    const url = new URL(this.baseUrl + options.path);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        url.searchParams.set(key, value);
      }
    }

    const headers: Record<string, string> = {
      "Authorization": `Bearer ${this.apiKey}`,
      "Content-Type": "application/json"
    };

    let attempt = 0;
    while (true) {
      const response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });

      const text = await response.text();
      let envelope: InfraiEnvelope<T> | null = null;
      if (text.length > 0) {
        envelope = JSON.parse(text) as InfraiEnvelope<T>;
      }

      if (envelope && typeof envelope.ok === "boolean") {
        if (!envelope.ok) {
          throw new InfraiError(envelope.error?.message || "Infrai request failed", response.status, envelope.error);
        }
        return envelope.data as T;
      }

      if (response.status === 429 && attempt < 3) {
        const retryAfter = response.headers.get("Retry-After");
        const retryMs = retryAfter ? Number(retryAfter) * 1000 : Math.pow(2, attempt) * 250;
        await new Promise((resolve) => setTimeout(resolve, retryMs));
        attempt += 1;
        continue;
      }

      if (response.status >= 500) {
        throw new InfraiError(`Transport failure (${response.status})`, response.status, text);
      }

      throw new InfraiError("Unexpected response", response.status, text);
    }
  }

  dns = {
    domain: {
      get: async (input: { domain: string }) => {
        return this.request<DomainGetResponse>({
          method: "GET",
          path: "/dns/domain/get",
          query: { domain: input.domain }
        });
      },
      add: async (input: { domain: string; vendor?: string; account_id?: string; metadata?: Record<string, unknown> }) => {
        return this.request<DomainAddResponse>({
          method: "POST",
          path: "/dns/domain/add",
          body: input
        });
      }
    },
    record: {
      upsert: async (input: { zone_id: string; record_type: string; name: string; content: string; ttl?: number; priority?: number; proxied?: boolean; metadata?: Record<string, unknown> }) => {
        return this.request<RecordUpsertResponse>({
          method: "PUT",
          path: "/dns/record/upsert",
          body: input
        });
      },
      list: async (input: { zone_id: string }) => {
        return this.request<RecordListResponse>({
          method: "GET",
          path: "/dns/record/list",
          query: { zone_id: input.zone_id }
        });
      }
    }
  };
}

export function createInfraiFromEnv(fetchImpl: typeof fetch = fetch): InfraiClient {
  const apiKey = process.env.INFRAI_API_KEY;
  if (!apiKey) {
    throw new Error("INFRAI_API_KEY is required");
  }
  return new InfraiClient(apiKey, fetchImpl);
}
