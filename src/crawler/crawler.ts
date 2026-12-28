import { DurableObject } from "cloudflare:workers";
import { isOwnSubdomain, siteOf } from "../address.ts";
import { rankCommunities } from "../boards/rank.ts";
import type { Settings } from "../settings.ts";
import { readCrawlerSettings, readDailyLimit, SettingsError } from "../settings.ts";
import type { DueCheck, Reading } from "./checks.ts";
import { findDueChecks, saveProblem, saveReading, secondsPerDay } from "./checks.ts";
import type { Errand, Opened } from "./errands.ts";
import { errandKinds } from "./errands.ts";
import type { FetchResult, Problem } from "./fetch.ts";
import { fetchPage, isLoginAddress } from "./fetch.ts";
import type { Counts, Software } from "./forums.ts";
import { readFrontPage, readMastodonWeeks, readRecentTopics, readTotals } from "./forums.ts";
import type { Robots } from "./robots.ts";
import { isAllowed, parseRobots } from "./robots.ts";

/** Each site is stored under its host name. */
const sitePrefix = "site:";

const maxRedirects = 5;
const robotsLastSeconds = secondsPerDay;

/** One community being checked, with what has been found so far. */
interface Job {
	id: number;
	/** The page to open next. */
	url: string;
	step: "front" | "index" | "totals" | "recent";
	redirects: number;
	checkedAt: number | null;
	software?: Software;
	counts: Counts;
	recentUrl?: string;
	/** Set once a redirect leads to another site. */
	moved?: boolean;
	/** The day it was put in the queue. */
	day: number;
	crashes: number;
}

/** An errand waiting for its turn. */
interface ErrandJob extends Errand {
	kind: string;
	redirects: number;
	crashes: number;
}

/** Everything known about one site. Its jobs wait for each other, so requests never overlap. */
interface Site {
	host: string;
	/** The earliest time of the next request, in milliseconds. */
	nextAt: number;
	/** Set while a request runs. If it is still set later, the request never ended. */
	started: boolean;
	robots?: { host: string; at: number; rules: Robots };
	/** Where robots.txt was redirected to. */
	robotsRedirect?: { url: string; count: number };
	jobs: Array<Job>;
	/** These wait until the site has no more jobs. Missing in what older versions stored. */
	errands?: Array<ErrandJob>;
}

interface Day {
	day: number;
	due: number;
	finished: number;
	failed: number;
	crashed: number;
	requests: number;
	bytes: number;
	busyMs: number;
	rowsWritten: number;
	/** The keys of the errands planned today, by kind. Missing in what older versions stored. */
	errands?: Record<string, Array<string>>;
}

/** Problems that mean the site doesn't want this visit, so nothing else on it is opened. */
const refusals = new Set<Problem>(["robots", "login", "bot-check", "refused"]);

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** Leaves out missing values, so that they don't replace known ones. */
function known(counts: Counts): Counts {
	return Object.fromEntries(Object.entries(counts).filter(([, value]) => value !== undefined));
}

/**
 * Visits the communities that are due. There is one crawler for the whole site, because that is
 * what keeps requests to one site apart, whichever job they are for.
 *
 * It wakes on a timer, sends at most one request to each of a few sites, and sleeps until the next
 * site is ready. All of its state is in its own storage, so it can stop at any moment.
 */
export class Crawler extends DurableObject<Env> {
	readonly #sites = new Map<string, Site>();
	#day: Day | undefined;
	/** The timer and the half-hourly call can overlap, and would plan the same errands twice. */
	#isPlanning = false;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		for (const [, site] of ctx.storage.kv.list<Site>({ prefix: sitePrefix })) {
			this.#sites.set(site.host, site);
		}
		this.#day = ctx.storage.kv.get<Day>("day");
	}

	/**
	 * Called twice an hour. Plans the day's checks once, adds what has turned up since, and restarts
	 * the timer if it was lost. It also works out the leaderboards, which visits no site.
	 */
	async wake(): Promise<void> {
		const settings = await readCrawlerSettings(this.env.DB);
		if (settings === undefined) {
			await this.#stop();
			return;
		}
		const today = Math.floor(nowSeconds() / secondsPerDay);
		await this.#saveDay();
		if (this.#day?.day !== today) {
			await this.#plan(today, settings);
		}
		await this.#goOn();
		await this.#setTimer();
		try {
			await rankCommunities(this.env.DB, today);
		} catch (error) {
			// Readings matter more, so they go on without it.
			console.error("Could not work out the leaderboards", error);
		}
	}

	override async alarm(): Promise<void> {
		let settings: Settings | undefined;
		try {
			settings = await readCrawlerSettings(this.env.DB);
		} catch (error) {
			if (error instanceof SettingsError) {
				// Trying again won't help. The next call starts the timer again.
				console.error(error.message);
				return;
			}
			throw error;
		}
		if (settings === undefined) {
			await this.#stop();
			return;
		}
		const limits = settings;
		const now = Date.now();
		const ready = this.#waiting()
			.filter((site) => site.nextAt <= now)
			// Due readings go first.
			.toSorted((a, b) => Number(b.jobs.length > 0) - Number(a.jobs.length > 0))
			.slice(0, limits.crawler_sites_at_once);
		await Promise.all(ready.map((site) => this.#visit(site, limits)));
		if (this.#day !== undefined) {
			this.ctx.storage.kv.put("day", this.#day);
		}
		await this.#goOn();
		await this.#setTimer();
	}

	/** Adds what the day's visits led to once they are done. Without any, the day is saved. */
	async #goOn(): Promise<void> {
		const day = this.#day;
		if (day === undefined || this.#isPlanning || this.#waiting().length > 0) {
			return;
		}
		if (day.day === Math.floor(nowSeconds() / secondsPerDay)) {
			await this.#planErrands(day, true);
		}
		if (this.#waiting().length === 0) {
			await this.#saveDay();
		}
	}

	#waiting(): Array<Site> {
		return [...this.#sites.values()]
			.filter((site) => site.jobs.length > 0 || (site.errands ?? []).length > 0)
			.toSorted((a, b) => a.nextAt - b.nextAt);
	}

	async #setTimer(): Promise<void> {
		const [next] = this.#waiting();
		if (next !== undefined) {
			await this.ctx.storage.setAlarm(Math.max(next.nextAt, Date.now()));
		}
	}

	/** Forgets everything. Whatever was due is still due when the crawler is switched on again. */
	async #stop(): Promise<void> {
		if (this.#sites.size === 0 && this.#day === undefined) {
			return;
		}
		await this.#saveDay();
		for (const host of this.#sites.keys()) {
			this.ctx.storage.kv.delete(sitePrefix + host);
		}
		this.#sites.clear();
		this.#day = undefined;
		this.ctx.storage.kv.delete("day");
		await this.ctx.storage.deleteAlarm();
	}

	async #plan(today: number, settings: Settings): Promise<void> {
		const { total, checks } = await findDueChecks(
			this.env.DB,
			today,
			settings.crawler_checks_per_day,
		);
		const day: Day = {
			day: today,
			due: total,
			finished: 0,
			failed: 0,
			crashed: 0,
			requests: 0,
			bytes: 0,
			busyMs: 0,
			rowsWritten: 0,
		};
		this.#day = day;
		this.ctx.storage.kv.put("day", day);

		const queued = new Set<number>();
		for (const site of this.#waiting()) {
			for (const job of site.jobs) {
				job.day = today;
				queued.add(job.id);
			}
			this.#save(site);
		}
		const changed = new Set<Site>();
		for (const check of checks) {
			if (!queued.has(check.id)) {
				changed.add(await this.#add(check, today, settings));
			}
		}
		for (const site of changed) {
			this.#save(site);
		}
		await this.#planErrands(day, false);
	}

	/**
	 * Adds errands of the kinds that are switched on: at first all of them, and later those that the
	 * day's visits led to. What is left from the day before counts too.
	 */
	async #planErrands(day: Day, isLater: boolean): Promise<void> {
		this.#isPlanning = true;
		try {
			await this.#addErrands(day, isLater);
		} finally {
			this.#isPlanning = false;
		}
	}

	async #addErrands(day: Day, isLater: boolean): Promise<void> {
		const waiting = [...this.#sites.values()].flatMap((site) => site.errands ?? []);
		const planned = { ...day.errands };
		const changed = new Set<Site>();
		for (const [kind, kindOf] of Object.entries(errandKinds)) {
			if (isLater && kindOf.followsUp !== true) {
				continue;
			}
			const known = new Set([
				...(planned[kind] ?? []),
				...waiting.flatMap((errand) => (errand.kind === kind ? errand.key : [])),
			]);
			try {
				const limit = await readDailyLimit(this.env.DB, kindOf.perDay);
				const room = limit - known.size;
				// Asks for more later on, because one that broke off can come up again.
				const errands =
					room > 0 ? await kindOf.plan(this.env.DB, day.day, isLater ? limit : room) : [];
				const added = errands.filter(({ key }) => !known.has(key)).slice(0, room);
				for (const { key, url, state } of added) {
					const parsed = URL.parse(url);
					if (parsed !== null && !known.has(key)) {
						known.add(key);
						const errand = { kind, key, url, state, redirects: 0, crashes: 0 };
						changed.add(this.#addErrand(this.#site(siteOf(parsed)), errand));
					}
				}
			} catch (error) {
				// Readings matter more, so they go on without it.
				console.error(`Could not plan the errands of the kind ${kind}`, error);
			}
			planned[kind] = [...known];
		}
		if (this.#day?.day === day.day) {
			this.#day = { ...this.#day, errands: planned };
			this.ctx.storage.kv.put("day", this.#day);
		}
		for (const site of changed) {
			this.#save(site);
		}
	}

	#addErrand(site: Site, errand: ErrandJob): Site {
		site.errands = [...(site.errands ?? []), errand];
		return site;
	}

	async #add(check: DueCheck, day: number, settings: Settings): Promise<Site> {
		const url = URL.parse(check.url);
		const job: Job = {
			...check,
			step: "front",
			redirects: 0,
			counts: {},
			day,
			crashes: 0,
		};
		const site = this.#site(url === null ? "" : siteOf(url));
		site.jobs.push(job);
		if (url === null) {
			await this.#fail(site, job, "private-address", settings);
		}
		return site;
	}

	#site(host: string): Site {
		const existing = this.#sites.get(host);
		if (existing !== undefined) {
			return existing;
		}
		const site: Site = { host, nextAt: 0, started: false, jobs: [] };
		this.#sites.set(host, site);
		return site;
	}

	#save(site: Site): void {
		// The crawler may have been switched off while a request was running.
		if (this.#sites.get(site.host) === site) {
			this.ctx.storage.kv.put(sitePrefix + site.host, site);
		}
	}

	/** Moves a site's first job one step forward, with at most one request. */
	async #visit(site: Site, settings: Settings): Promise<void> {
		const [job] = site.jobs;
		if (job === undefined) {
			await this.#visitForErrand(site, settings);
			return;
		}
		try {
			if (site.started) {
				// Usually a new version of the site replaced this object. Twice in a row is no accident.
				site.started = false;
				job.crashes += 1;
				this.#count({ crashed: 1 });
				if (job.crashes > 1) {
					await this.#fail(site, job, "crashed", settings);
					this.#save(site);
					return;
				}
			}
			const url = new URL(job.url);
			if (this.#robotsFor(site, url) === undefined) {
				const problem = await this.#openRobots(site, url, settings);
				if (problem !== undefined) {
					await this.#fail(site, job, problem, settings);
				}
			} else {
				await this.#openPage(site, job, url, settings);
			}
			site.started = false;
		} catch (error) {
			// The job stays marked as started, so it is tried once more and then given up.
			console.error("A check stopped unexpectedly", error);
			site.nextAt = Math.max(site.nextAt, Date.now() + settings.crawler_site_gap_seconds * 1000);
		}
		this.#save(site);
	}

	#robotsFor(site: Site, url: URL): Robots | undefined {
		const { robots } = site;
		return robots?.host === url.host && robots.at + robotsLastSeconds > nowSeconds()
			? robots.rules
			: undefined;
	}

	/** Every request goes through here, so that the time between them is always kept. */
	async #request(site: Site, url: URL, settings: Settings): Promise<FetchResult> {
		const gap = Math.max(settings.crawler_site_gap_seconds, site.robots?.rules.delay ?? 0) * 1000;
		const startedAt = Date.now();
		site.started = true;
		site.nextAt = startedAt + gap;
		this.#save(site);
		const result = await fetchPage(url, {
			timeoutSeconds: settings.crawler_timeout_seconds,
			maxKilobytes: settings.crawler_max_page_kilobytes,
		});
		const endedAt = Date.now();
		site.nextAt = endedAt + gap;
		this.#count({ requests: 1, bytes: result.bytes, busyMs: endedAt - startedAt });
		return result;
	}

	/** Returns the problem when the site has to be left alone. */
	async #openRobots(site: Site, page: URL, settings: Settings): Promise<Problem | undefined> {
		const url = new URL(site.robotsRedirect?.url ?? new URL("/robots.txt", page));
		const result = await this.#request(site, url, settings);
		const redirects = site.robotsRedirect?.count ?? 0;
		site.robotsRedirect = undefined;

		if (result.kind === "redirect" && siteOf(result.to) === site.host && redirects < maxRedirects) {
			site.robotsRedirect = { url: result.to.href, count: redirects + 1 };
			return undefined;
		}
		if (result.kind === "problem" && result.problem !== "not-found") {
			// Without an answer, everything counts as closed.
			const unreadable = result.problem === "too-large" || result.problem === "wrong-type";
			return unreadable ? "robots" : result.problem;
		}
		// No file, or one that leads nowhere, means no rules.
		const rules = result.kind === "page" ? parseRobots(result.page.text) : { rules: [] };
		site.robots = { host: page.host, at: nowSeconds(), rules };
		site.nextAt = Math.max(site.nextAt, Date.now() + (rules.delay ?? 0) * 1000);
		return undefined;
	}

	/** Moves a site's first errand one step forward, with at most one request. */
	async #visitForErrand(site: Site, settings: Settings): Promise<void> {
		const [errand] = site.errands ?? [];
		if (errand === undefined) {
			return;
		}
		try {
			if (site.started) {
				site.started = false;
				errand.crashes += 1;
				this.#count({ crashed: 1 });
				if (errand.crashes > 1) {
					await this.#readErrand(site, errand, { problem: "crashed" });
					this.#save(site);
					return;
				}
			}
			const url = new URL(errand.url);
			if (this.#robotsFor(site, url) === undefined) {
				if (!(await this.#mayRequest(errand))) {
					site.started = false;
					this.#endErrand(site, errand);
					this.#save(site);
					return;
				}
				const problem = await this.#openRobots(site, url, settings);
				if (problem !== undefined) {
					await this.#readErrand(site, errand, { problem });
				}
			} else {
				await this.#openForErrand(site, errand, url, settings);
			}
			site.started = false;
		} catch (error) {
			if (errand.crashes > 0) {
				this.#endErrand(site, errand);
				site.started = false;
			} else {
				site.started = true;
			}
			console.error(`An errand of the kind ${errand.kind} stopped unexpectedly`, error);
			site.nextAt = Math.max(site.nextAt, Date.now() + settings.crawler_site_gap_seconds * 1000);
		}
		this.#save(site);
	}

	async #mayRequest({ kind, key, url, state }: ErrandJob): Promise<boolean> {
		const allowed = errandKinds[kind]?.mayRequest?.(this.env.DB, { key, url, state }, nowSeconds());
		return (await allowed) ?? true;
	}

	async #openForErrand(site: Site, errand: ErrandJob, url: URL, settings: Settings): Promise<void> {
		const robots = this.#robotsFor(site, url);
		if (robots === undefined || !isAllowed(robots, url)) {
			await this.#readErrand(site, errand, { problem: "robots" });
			return;
		}
		if (!(await this.#mayRequest(errand))) {
			this.#endErrand(site, errand);
			return;
		}
		const result = await this.#request(site, url, settings);
		if (result.kind !== "redirect") {
			await this.#readErrand(site, errand, result);
			return;
		}
		errand.redirects += 1;
		if (isLoginAddress(result.to)) {
			await this.#readErrand(site, errand, { problem: "login" });
		} else if (errand.redirects > maxRedirects) {
			await this.#readErrand(site, errand, { problem: "too-many-redirects" });
		} else {
			this.#sendErrand(site, errand, result.to);
		}
	}

	/** Hands over what was opened, and goes on to the next page if there is one. */
	async #readErrand(site: Site, errand: ErrandJob, opened: Opened): Promise<void> {
		const { key, url, state } = errand;
		const next = await errandKinds[errand.kind]?.read(
			this.env.DB,
			{ key, url, state },
			opened,
			nowSeconds(),
		);
		const to = next === undefined ? null : URL.parse(next.url);
		// Nothing more is opened after a crash, which could go on forever.
		if (next === undefined || to === null || errand.crashes > 1) {
			this.#endErrand(site, errand);
			return;
		}
		errand.state = next.state;
		errand.redirects = 0;
		this.#sendErrand(site, errand, to);
	}

	/** Another site has its own rules and its own waiting time. */
	#sendErrand(site: Site, errand: ErrandJob, to: URL): void {
		errand.url = to.href;
		const host = siteOf(to);
		if (host !== site.host) {
			this.#endErrand(site, errand);
			this.#save(this.#addErrand(this.#site(host), errand));
		}
	}

	#endErrand(site: Site, errand: ErrandJob): void {
		site.errands = site.errands?.filter((other) => other !== errand);
	}

	async #openPage(site: Site, job: Job, url: URL, settings: Settings): Promise<void> {
		const robots = this.#robotsFor(site, url);
		if (robots === undefined || !isAllowed(robots, url)) {
			await (job.step === "front"
				? this.#fail(site, job, "robots", settings)
				: this.#next(site, job, settings));
			return;
		}
		const result = await this.#request(site, url, settings);
		if (result.kind === "redirect") {
			await this.#follow(site, job, result.to, settings);
			return;
		}
		if (result.kind === "problem") {
			// A missing or broken extra page doesn't spoil what was already read.
			await (job.step === "front" || refusals.has(result.problem)
				? this.#fail(site, job, result.problem, settings)
				: this.#next(site, job, settings));
			return;
		}
		if (job.moved === true) {
			await this.#fail(site, job, "moved", settings);
			return;
		}
		const now = nowSeconds();
		switch (job.step) {
			case "front": {
				const { software, totalsUrl, indexUrl, recentUrl, ...counts } = await readFrontPage(
					result.page,
					now,
				);
				if (software === undefined) {
					await this.#fail(site, job, "unknown-software", settings);
					return;
				}
				job.software = software;
				job.counts = known(counts);
				job.recentUrl = recentUrl?.href;
				if (totalsUrl !== undefined) {
					job.step = "totals";
					job.url = totalsUrl.href;
					return;
				}
				if (indexUrl !== undefined && counts.posts === undefined) {
					// The dates on such a front page can be those of articles.
					job.counts = {};
					job.step = "index";
					job.url = indexUrl.href;
					return;
				}
				break;
			}
			case "index": {
				const { software, posts, members, online, lastPostAt, recentUrl } = await readFrontPage(
					result.page,
					now,
				);
				if (software === job.software) {
					job.counts = known({ posts, members, online, lastPostAt });
					job.recentUrl = recentUrl?.href ?? job.recentUrl;
				}
				break;
			}
			case "totals":
				job.counts = known(await readTotals(job.software, result.page, now));
				break;
			default: {
				if (job.software === "Mastodon") {
					const lately = await readMastodonWeeks(result.page, now);
					await this.#finish(site, job, { ...job.counts, lately }, settings);
					return;
				}
				const { newTopics, lastPostAt } = await readRecentTopics(result.page, job.checkedAt, now);
				await this.#finish(
					site,
					job,
					{
						...job.counts,
						lastPostAt: job.counts.lastPostAt ?? lastPostAt,
						// XenForo's list has the latest replies first, so it can't be used for counting.
						newTopics:
							job.counts.posts === undefined && job.software !== "XenForo" ? newTopics : undefined,
					},
					settings,
				);
				return;
			}
		}
		await this.#next(site, job, settings);
	}

	/** Goes on to the list of recent topics if it is needed, or finishes. */
	async #next(site: Site, job: Job, settings: Settings): Promise<void> {
		const { posts, lastPostAt } = job.counts;
		const useful = lastPostAt === undefined || (posts === undefined && job.software !== "XenForo");
		if (job.step !== "recent" && job.recentUrl !== undefined && useful) {
			job.step = "recent";
			job.url = job.recentUrl;
			return;
		}
		await this.#finish(site, job, job.counts, settings);
	}

	async #follow(site: Site, job: Job, to: URL, settings: Settings): Promise<void> {
		job.redirects += 1;
		if (isLoginAddress(to)) {
			await this.#fail(site, job, "login", settings);
			return;
		}
		if (job.redirects > maxRedirects) {
			await this.#fail(site, job, "too-many-redirects", settings);
			return;
		}
		const from = new URL(job.url);
		job.url = to.href;
		const host = siteOf(to);
		if (host === site.host) {
			return;
		}
		if (job.step !== "front") {
			// Only the front page is followed to another site, to find out where a community went.
			await this.#next(site, job, settings);
			return;
		}
		// The other site has its own rules and its own waiting time.
		job.moved ||= !isOwnSubdomain(from, to);
		site.jobs.shift();
		const other = this.#site(host);
		other.jobs.push(job);
		this.#save(other);
	}

	async #finish(
		site: Site,
		job: Job,
		counts: Omit<Reading, "software">,
		settings: Settings,
	): Promise<void> {
		const { posts, members, lastPostAt, newTopics, lately } = counts;
		const empty = [posts, members, lastPostAt, newTopics, lately].every(
			(value) => value === undefined,
		);
		if (empty || job.software === undefined) {
			await this.#fail(site, job, "no-numbers", settings);
			return;
		}
		const rowsWritten = await saveReading(
			this.env.DB,
			job.id,
			{ ...counts, software: job.software },
			nowSeconds(),
			settings,
		);
		this.#end(site, job);
		this.#count({ rowsWritten });
	}

	async #fail(site: Site, job: Job, problem: Problem, settings: Settings): Promise<void> {
		const moved = job.moved === true && problem !== "private-address";
		const rowsWritten = await saveProblem(
			this.env.DB,
			job.id,
			moved ? "moved" : problem,
			nowSeconds(),
			settings,
			moved ? job.url : undefined,
		);
		this.#end(site, job);
		this.#count({ failed: 1, rowsWritten });
	}

	#end(site: Site, job: Job): void {
		site.jobs = site.jobs.filter((other) => other !== job);
		if (job.day === this.#day?.day) {
			this.#count({ finished: 1 });
		}
	}

	#count(amounts: Partial<Omit<Day, "day" | "due" | "errands">>): void {
		const day = this.#day;
		if (day !== undefined) {
			this.#day = {
				...day,
				finished: day.finished + (amounts.finished ?? 0),
				failed: day.failed + (amounts.failed ?? 0),
				crashed: day.crashed + (amounts.crashed ?? 0),
				requests: day.requests + (amounts.requests ?? 0),
				bytes: day.bytes + (amounts.bytes ?? 0),
				busyMs: day.busyMs + (amounts.busyMs ?? 0),
				rowsWritten: day.rowsWritten + (amounts.rowsWritten ?? 0),
			};
		}
	}

	/** Copies the day's figures to the database, where they can be looked up. */
	async #saveDay(): Promise<void> {
		const day = this.#day;
		if (day === undefined) {
			return;
		}
		await this.env.DB.prepare(
			`INSERT INTO crawl_days
				(day, due, finished, failed, crashed, requests, bytes, busy_ms, rows_written)
			VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
			ON CONFLICT DO UPDATE SET due = ?2, finished = ?3, failed = ?4, crashed = ?5, requests = ?6,
				bytes = ?7, busy_ms = ?8, rows_written = ?9
			WHERE requests <> ?6 OR finished <> ?3 OR crashed <> ?5`,
		)
			.bind(
				day.day,
				day.due,
				day.finished,
				day.failed,
				day.crashed,
				day.requests,
				day.bytes,
				day.busyMs,
				day.rowsWritten,
			)
			.run();
	}
}
