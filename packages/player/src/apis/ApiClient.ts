import { z } from 'zod';

import {
  isOfflineBlockedUrl,
  isOfflineError,
  OfflineError,
} from '../services/connectivity';
import { Logger } from '../services/logger';
import {
  guardOutgoingRequest,
  isStrictOfflineError,
} from '../services/privacyGuard';

export type ApiSource = {
  name: string;
  url: (path: string) => string;
  /** Append a timestamp; GitCafe's raw endpoint rejects unknown params. */
  cacheBust?: boolean;
};

type SourceError = {
  source: string;
  error: unknown;
};

export class ApiClient {
  constructor(protected readonly sources: ApiSource[]) {}

  protected async fetch<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const result = await this.fetchWithText(path, schema);
    return result.data;
  }

  /**
   * Fetch and validate a JSON document, keeping the raw text and the source
   * that served it. Registry signing needs the exact bytes, and the signature
   * file must come from the same forge as the payload.
   */
  protected async fetchWithText<T>(
    path: string,
    schema: z.ZodType<T>,
  ): Promise<{ data: T; text: string; source: ApiSource }> {
    const failures: SourceError[] = [];

    for (const source of this.sources) {
      try {
        const text = await this.readSource(source, path);
        const data = this.parseResponse(text, schema, source, path);
        return { data, text, source };
      } catch (error) {
        if (isStrictOfflineError(error) || isOfflineError(error)) {
          throw error;
        }
        failures.push({ source: source.name, error });
        Logger.http.warn(
          `Source ${source.name} failed for ${path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const last = failures.at(-1)?.error;
    throw last instanceof Error
      ? last
      : new Error(`Every source failed for ${path}`);
  }

  /**
   * Fetch a JSON document plus its signature sidecar from the same source and
   * run the verifier before returning anything. Any failure (bad signature,
   * missing sidecar, malformed JSON) moves on to the next source.
   */
  protected async fetchSigned<T>(
    path: string,
    signaturePath: string,
    schema: z.ZodType<T>,
    verify: (payload: string, signature: string) => Promise<void>,
  ): Promise<T> {
    const failures: SourceError[] = [];

    for (const source of this.sources) {
      try {
        const text = await this.readSource(source, path);
        const data = this.parseResponse(text, schema, source, path);
        const signature = await this.readSource(source, signaturePath);
        await verify(text, signature);
        return data;
      } catch (error) {
        if (isStrictOfflineError(error) || isOfflineError(error)) {
          throw error;
        }
        failures.push({ source: source.name, error });
        Logger.http.warn(
          `Source ${source.name} failed for signed ${path}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const last = failures.at(-1)?.error;
    throw last instanceof Error
      ? last
      : new Error(`Every source failed for signed ${path}`);
  }

  private parseResponse<T>(
    text: string,
    schema: z.ZodType<T>,
    source: ApiSource,
    path: string,
  ): T {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON from ${source.name} for ${path}`);
    }

    try {
      return schema.parse(json);
    } catch (error) {
      if (error instanceof z.ZodError) {
        Logger.http.error(
          `Schema validation failed for ${path}: ${error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join(', ')}`,
        );
      }
      throw error;
    }
  }

  private async readSource(source: ApiSource, path: string): Promise<string> {
    const url = new URL(source.url(path));
    if (source.cacheBust !== false) {
      url.searchParams.set('t', Date.now().toString());
    }
    const href = url.toString();

    guardOutgoingRequest(href, { kind: 'app-api' });

    if (isOfflineBlockedUrl(href)) {
      throw new OfflineError();
    }

    Logger.http.debug(`GET ${href} (${source.name})`);

    const response = await fetch(href);

    if (!response.ok) {
      Logger.http.warn(`GET ${href} -> ${response.status}`);
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    Logger.http.debug(`GET ${href} -> ${response.status}`);

    return response.text();
  }
}
