FROM apify/actor-node:20

COPY . ./

RUN npm install --quiet --omit=dev --include=optional && (npm list || true)

CMD npm run start --silent
