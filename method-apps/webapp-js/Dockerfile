# The app as a container image, for any container host. Mistral's app hosting
# builds the `runtime` stage, as mistral.json says.
#
# The key is never in the image: give the running container the one README.md
# names.
# The server listens on every interface, as a container's must, and nothing in
# the app signs its visitors in, so put the host's own sign-in in front of it.

FROM node:22-bookworm-slim AS build
# HUSKY=0: there is no git repository to hook in here.
ENV CI=true HUSKY=0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The build's cache and the tools it needed stay out of the runtime image, and
# what goes into it is readable by the server's user, whatever the modes of the
# project's files are on the machine that builds it.
RUN npm run build && rm -rf .next/cache && npm prune --omit=dev --ignore-scripts && chmod -R a+rX .

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
WORKDIR /app
COPY --from=build /app/package.json /app/next.config.js ./
COPY --from=build /app/node_modules ./node_modules
# Next writes its cache under .next while it serves, so the server's user owns it.
COPY --from=build --chown=1000:1000 /app/.next ./.next
# A method kept as .mthds files is read from here at each run (src/lib/loadBundle.ts).
COPY --from=build /app/methods ./methods
# The app has no public/ directory. If you add one, copy it here as well:
# COPY --from=build /app/public ./public
EXPOSE 3000
# The image's `node` user, by number so a host can check it is not root.
USER 1000
# `next start` takes its port from PORT.
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
