const { PrismaClient } = require('./dashboard/node_modules/@prisma/client');
const prisma = new PrismaClient();
async function main() {
  const searches = [
      {
        "keywords": "UI UX Designer",
        "location": "Bengaluru",
        "experienceYears": "1"
      },
      {
        "keywords": "Product Designer",
        "location": "Remote",
        "experienceYears": "1"
      }
  ];
  await prisma.configuration.update({
    where: { id: 1 },
    data: { searches: JSON.stringify(searches) }
  });
  console.log('Searches seeded!');
}
main().catch(console.error).finally(()=>prisma.$disconnect());
