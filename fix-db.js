import('dotenv/config').then(() => import('./src/utils/db.js').then(async m => {
  const config = await m.prisma.configuration.findUnique({where:{id:1}});
  let searches = JSON.parse(config.searches);
  searches = searches.map(s => ({...s, maxAgeDays: 3}));
  await m.prisma.configuration.update({where:{id:1}, data: {searches: JSON.stringify(searches)}});
  console.log('Added maxAgeDays: 3 to searches.');
  process.exit(0);
}));
