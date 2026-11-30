FROM ollama/ollama:latest
ENV OLLAMA_MODELS=/models OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_CONTEXT_LENGTH=8192
COPY start.sh /usr/local/bin/start-ollama
ENTRYPOINT ["/bin/sh", "/usr/local/bin/start-ollama"]
