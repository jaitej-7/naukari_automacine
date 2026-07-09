const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
async function main() {
  const config = await prisma.configuration.findUnique({where: {id: 1}});
  console.log(config.searchParams);
}
main().catch(console.error).finally(()=>prisma.$disconnect());
