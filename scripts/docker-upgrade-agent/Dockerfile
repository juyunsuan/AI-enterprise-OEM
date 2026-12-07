# 宿主机 Docker 升级助手：需要 docker compose、Node、数据库客户端与 GNU tar。
FROM docker:27-cli

RUN apk add --no-cache \
    nodejs \
    mariadb-client \
    postgresql-client \
    docker-cli-compose \
    tar \
    gzip \
    git

COPY agent.mjs /opt/upgrade-agent.mjs

ENTRYPOINT ["node", "/opt/upgrade-agent.mjs"]