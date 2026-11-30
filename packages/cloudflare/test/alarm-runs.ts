import {AlarmSchedule} from "../src/alarm-schedule";

const JOBS = ["outbox", "sync", "import", "embeddings"] as const;

/** A test object's alarm runs, recorded so a test can await the background work they do instead of polling for its result. */
export class AlarmRuns
{
	private running: Promise<void> | undefined;
	/** Woken when the next alarm run starts. */
	private readonly waiting: (() => void)[] = [];

	constructor(private readonly storage: DurableObjectStorage)
	{
	}

	/** Run one alarm, recorded as in flight until it ends. */
	async run(alarm: () => Promise<void>): Promise<void>
	{
		const run = alarm();
		this.running = run;
		for (const wake of this.waiting.splice(0))
		{
			wake();
		}
		try
		{
			await run;
		}
		finally
		{
			if (this.running === run)
			{
				this.running = undefined;
			}
		}
	}

	/**
	 * Resolve once no alarm runs and no job is due: await the run in flight, then each run a job due by now needs, as the
	 * runtime fires the real alarm for it. A job due later, such as the hourly catch-up, does not hold it up.
	 */
	async settled(): Promise<void>
	{
		for (;;)
		{
			const running = this.running;
			if (running !== undefined)
			{
				// A run that throws has still ended; the next pass waits for any job it left due.
				await Promise.allSettled([running]);
				if (this.running === running)
				{
					this.running = undefined;
				}
				continue;
			}
			if (!this.due())
			{
				return;
			}
			await new Promise<void>((resolve) =>
			{
				this.waiting.push(resolve);
			});
		}
	}

	private due(): boolean
	{
		const schedule = new AlarmSchedule(this.storage);
		const now = Date.now();
		return JOBS.some((job) =>
		{
			const at = schedule.due(job);
			return at !== null && at <= now;
		});
	}
}
