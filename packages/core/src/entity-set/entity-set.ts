import { FourDError, isFourDError } from "../errors/four-d-error.js";
import type { CoreRequester } from "../client/requester.js";
import type { EntitySet, Selection } from "../types.js";
import { parseSelection } from "../datastore/parse.js";

/** Server-side selection cache. Never used as offline persistence. */
export class DefaultEntitySet<T extends object> implements EntitySet<T> {
  readonly id: string;
  readonly dataClass: string;
  private readonly requester: CoreRequester;
  private released = false;

  constructor(id: string, dataClass: string, requester: CoreRequester) {
    this.id = id;
    this.dataClass = dataClass;
    this.requester = requester;
  }

  private assertLive(): void {
    if (this.released) {
      throw new FourDError("not-found", "Entity set has been released", {
        details: { operation: `entitySet:${this.id}` },
      });
    }
  }

  private entitySetId(): string {
    // 4D entity set URIs may be returned as "$entityset/{id}" or a full URI.
    const raw = this.id;
    const marker = "$entityset/";
    const index = raw.indexOf(marker);
    return index >= 0 ? raw.slice(index + marker.length) : raw;
  }

  async page(options: { top?: number; skip?: number; attributes?: string[] } = {}): Promise<Selection<T>> {
    this.assertLive();
    const maxPageSize = this.requester.configuration.maxPageSize;
    const top = options.top ?? this.requester.configuration.defaultPageSize;
    if (top > maxPageSize) {
      throw new FourDError("validation", `top exceeds maxPageSize (${maxPageSize})`);
    }
    const params: Record<string, string | number | boolean | undefined> = { $top: top };
    if (options.skip !== undefined) params.$skip = options.skip;
    if (options.attributes && options.attributes.length > 0) {
      params.$attributes = options.attributes.join(",");
    }
    const url = this.requester.uri.withQuery(
      this.requester.uri.entitySet(this.dataClass, this.entitySetId()),
      params,
    );
    const response = await this.requester.request<unknown>("GET", url, {
      operation: `entitySet.page:${this.dataClass}:${this.entitySetId()}`,
    });
    return parseSelection<T>(response.data, options.skip ?? 0);
  }

  async refresh(): Promise<void> {
    this.assertLive();
    await this.requester.request<unknown>(
      "GET",
      this.requester.uri.withQuery(this.requester.uri.entitySet(this.dataClass, this.entitySetId()), { $top: 0 }),
      { operation: `entitySet.refresh:${this.dataClass}:${this.entitySetId()}` },
    );
  }

  async release(): Promise<void> {
    if (this.released) return;
    // Current 4D releases cached entity sets with POST
    // /<dataclass>/$entityset/$release and a body of set identifiers. Older
    // 21.x servers still accept (and only accept) the legacy GET
    // /<dataclass>/$entityset/{id}?$method=release. Fall back to the legacy
    // form only when the server says the new endpoint does not exist.
    const operation = `entitySet.release:${this.dataClass}:${this.entitySetId()}`;
    try {
      await this.requester.request<unknown>("POST", this.requester.uri.entitySetRelease(this.dataClass), {
        body: [this.entitySetId()],
        operation,
      });
    } catch (error) {
      if (!isFourDError(error) || error.kind !== "not-found") throw error;
      const legacyUrl = this.requester.uri.withQuery(
        this.requester.uri.entitySet(this.dataClass, this.entitySetId()),
        { $method: "release" },
      );
      await this.requester.request<unknown>("GET", legacyUrl, { operation });
    }
    this.released = true;
  }
}
