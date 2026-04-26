-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;
-- Enable pg_trgm for BM25-style full-text search
CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- Enable uuid generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
