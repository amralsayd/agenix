FROM node:26-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pil jq && rm -rf /var/lib/apt/lists/*
COPY server.mjs run.mjs run.py /runner/
# Root only starts and stops the scripts. Each script works as a user of its own, which owns nothing here.
CMD ["node", "/runner/server.mjs"]
