FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /app
COPY package*.json ./
RUN npm install
RUN npm install puppeteer-extra-plug""in-stealth
COPY . .
RUN npx prisma generate
EXPOSE 7860
CMD ["npm", "start"]
