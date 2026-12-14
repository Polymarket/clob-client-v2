import type { WsBookEvent, WsPriceChangeEntry, WsPriceChangeEvent } from "./types/clob.js";

export type BookSyncAction = "buffered" | "applied" | "ignored_stale" | "needs_resync";

export type BookResyncReason =
	| "missing_sequence"
	| "snapshot_lagged"
	| "sequence_gap"
	| "epoch_changed";

export interface BookSyncResult {
	action: BookSyncAction;
	reason?: BookResyncReason;
	detail?: string;
}

export interface TokenBook {
	assetId: string;
	bids: Map<string, string>;
	asks: Map<string, string>;
}

type BufferedFrame =
	| { kind: "book"; event: WsBookEvent }
	| { kind: "price_change"; event: WsPriceChangeEvent };

function isZeroSize(size: string | undefined): boolean {
	if (!size || size === "0") {
		return true;
	}
	const parsed = Number(size);
	return Number.isFinite(parsed) && parsed === 0;
}

function extractMessageSequence(
	entries: WsPriceChangeEntry[],
): { epoch: string; seqs: number[] } | { reason: BookResyncReason; detail: string } {
	let epoch: string | undefined;
	const seqSet = new Set<number>();
	for (const entry of entries) {
		if (
			!entry.epoch ||
			typeof entry.seq !== "number" ||
			!Number.isInteger(entry.seq) ||
			entry.seq < 0
		) {
			return { reason: "missing_sequence", detail: "price_change entry missing epoch/seq" };
		}
		if (epoch === undefined) {
			epoch = entry.epoch;
		} else if (entry.epoch !== epoch) {
			return { reason: "epoch_changed", detail: "mixed epochs within price_change message" };
		}
		seqSet.add(entry.seq);
	}
	if (!epoch || seqSet.size === 0) {
		return { reason: "missing_sequence", detail: "empty price_change sequence" };
	}
	return { epoch, seqs: Array.from(seqSet).sort((a, b) => a - b) };
}

/**
 * Synchronizes one market's outcome books from WebSocket `book` snapshots and
 * `price_change` deltas using `(epoch, seq)`.
 */
export class MarketBookSync {
	public readonly market: string;
	private _synced = false;
	private _epoch: string | undefined;
	private _seq: number | undefined;
	private readonly books = new Map<string, TokenBook>();
	private buffer: BufferedFrame[] = [];

	constructor(market: string) {
		this.market = market;
	}

	get synced(): boolean {
		return this._synced;
	}

	get epoch(): string | undefined {
		return this._epoch;
	}

	get seq(): number | undefined {
		return this._seq;
	}

	getBook(assetId: string): TokenBook | undefined {
		return this.books.get(assetId);
	}

	reset(): void {
		this._synced = false;
		this._epoch = undefined;
		this._seq = undefined;
		this.books.clear();
		this.buffer = [];
	}

	onBook(event: WsBookEvent): BookSyncResult {
		if (
			!event.epoch ||
			typeof event.seq !== "number" ||
			!Number.isInteger(event.seq) ||
			event.seq < 0
		) {
			return {
				action: "needs_resync",
				reason: "missing_sequence",
				detail: "book frame missing epoch/seq",
			};
		}
		if (!this._synced) {
			this.replaceBook(event);
			this._epoch = event.epoch;
			this._seq = event.seq;
			this._synced = true;
			return this.drainBuffer();
		}

		if (event.epoch !== this._epoch) {
			this.replaceBook(event);
			this._epoch = event.epoch;
			this._seq = event.seq;
			return { action: "applied" };
		}

		if (event.seq < (this._seq as number)) {
			return { action: "ignored_stale" };
		}

		// equal seq is normal on a trade's book frame; higher seq resets the book
		this.replaceBook(event);
		this._seq = event.seq;
		return { action: "applied" };
	}

	onPriceChange(event: WsPriceChangeEvent): BookSyncResult {
		if (!event.price_changes || event.price_changes.length === 0) {
			return { action: "ignored_stale" };
		}
		if (!this._synced) {
			this.buffer.push({ kind: "price_change", event });
			return { action: "buffered" };
		}
		return this.applyPriceChange(event.price_changes, false);
	}

	private drainBuffer(): BookSyncResult {
		const pending = this.buffer;
		this.buffer = [];
		for (const frame of pending) {
			const result =
				frame.kind === "book"
					? this.onBook(frame.event)
					: this.applyPriceChange(frame.event.price_changes, true);
			if (result.action === "needs_resync") {
				return result;
			}
		}
		return { action: "applied" };
	}

	private applyPriceChange(entries: WsPriceChangeEntry[], replaying: boolean): BookSyncResult {
		const extracted = extractMessageSequence(entries);
		if ("reason" in extracted) {
			return { action: "needs_resync", reason: extracted.reason, detail: extracted.detail };
		}
		const { epoch, seqs } = extracted;
		if (epoch !== this._epoch) {
			return {
				action: "needs_resync",
				reason: "epoch_changed",
				detail: `epoch changed from ${this._epoch} to ${epoch}`,
			};
		}

		const currentSeq = this._seq as number;
		const first = seqs[0];
		const last = seqs[seqs.length - 1];
		if (replaying && last <= currentSeq) {
			return { action: "ignored_stale" };
		}
		if (first !== currentSeq + 1) {
			if (replaying && first > currentSeq + 1) {
				return {
					action: "needs_resync",
					reason: "snapshot_lagged",
					detail: `snapshot seq=${currentSeq} lagged first buffered delta seq=${first}`,
				};
			}
			return {
				action: "needs_resync",
				reason: "sequence_gap",
				detail: `expected seq ${currentSeq + 1}, got ${first}`,
			};
		}
		for (let i = 1; i < seqs.length; i++) {
			if (seqs[i] !== seqs[i - 1] + 1) {
				return {
					action: "needs_resync",
					reason: "sequence_gap",
					detail: `non-contiguous seqs within message: ${seqs[i - 1]} -> ${seqs[i]}`,
				};
			}
		}

		for (const entry of entries) {
			const tb = this.ensureBook(entry.asset_id);
			const levels = entry.side.toUpperCase() === "SELL" ? tb.asks : tb.bids;
			if (isZeroSize(entry.size)) {
				levels.delete(entry.price);
			} else {
				levels.set(entry.price, entry.size);
			}
		}

		this._seq = last;
		return { action: "applied" };
	}

	private replaceBook(event: WsBookEvent): void {
		const tb = this.ensureBook(event.asset_id);
		tb.bids.clear();
		tb.asks.clear();
		for (const level of event.bids ?? []) {
			if (!isZeroSize(level.size)) {
				tb.bids.set(level.price, level.size);
			}
		}
		for (const level of event.asks ?? []) {
			if (!isZeroSize(level.size)) {
				tb.asks.set(level.price, level.size);
			}
		}
	}

	private ensureBook(assetId: string): TokenBook {
		let tb = this.books.get(assetId);
		if (!tb) {
			tb = { assetId, bids: new Map(), asks: new Map() };
			this.books.set(assetId, tb);
		}
		return tb;
	}
}
