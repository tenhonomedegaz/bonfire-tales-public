import 'reflect-metadata';
import { container } from 'tsyringe';

import { registerDependencies } from '@/shared/container';
import { prisma } from '@/shared/infra/database/prisma';
import {
  InitializeLegacyColabCyclesUseCase,
  LegacyTransitionMode,
} from '@/modules/members/useCases/InitializeLegacyColabCyclesUseCase';

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const legacyMode: LegacyTransitionMode = args.has('--current-cycle-only')
    ? 'conservative_current_cycle_only'
    : 'conservative_until_renewal';

  registerDependencies();
  await prisma.$connect();

  const useCase = container.resolve(InitializeLegacyColabCyclesUseCase);
  const result = await useCase.execute({
    dryRun: !apply,
    legacyMode,
  });

  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
