import { TRIP_GENERATION_WINDOW_DAYS } from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { OperatorService } from '../modules/operator/service.js';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function startTripGenerationJob(
  operatorService: OperatorService,
  logger: FastifyBaseLogger,
): { stop: () => void } {
  const runOnce = async () => {
    try {
      const result = await operatorService.generateTripsForWindow({
        windowDays: TRIP_GENERATION_WINDOW_DAYS,
      });
      logger.info({ generatedCount: result.generatedCount }, 'Daily trip generation completed');
    } catch (error) {
      logger.error({ err: error }, 'Daily trip generation failed');
    }
  };

  const timer = setInterval(() => {
    void runOnce();
  }, TWENTY_FOUR_HOURS_MS);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
  };
}
