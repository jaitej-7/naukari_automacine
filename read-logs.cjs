const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
async function main() {
  const runs = await prisma.botRun.findMany({orderBy: {createdAt: 'desc'}, take: 3});
  for (const run of runs) {
    console.log('Run:', run.id, 'Status:', run.status);
    console.log('Logs:', JSON.parse(run.logs));
    console.log('---');
  }
}
main().catch(console.error).finally(()=>prisma.$disconnect());
