FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY services/media-engine/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY services/media-engine/app ./app
COPY services/media-engine/tests ./tests
EXPOSE 8014
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8014"]
