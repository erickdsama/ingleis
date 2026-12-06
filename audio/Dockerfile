FROM rust:1.91-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake clang && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/ingleis-audio /usr/local/bin/ingleis-audio
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
ENV BIND=0.0.0.0:8090 STORAGE_DIR=/data/audio WHISPER_MODEL=/models/ggml-small.bin
EXPOSE 8090
CMD ["/usr/local/bin/entrypoint.sh"]
