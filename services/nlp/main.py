"""
ShopSense - FastAPI NLP Service
Provides: query parsing, semantic embeddings, reranking, multimodal search
"""

import os
import base64
import logging
import numpy as np
from typing import List, Optional, Dict, Any
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    import pathlib
    _env = pathlib.Path(__file__).resolve().parent.parent.parent / ".env"
    if _env.exists():
        from dotenv import load_dotenv
        load_dotenv(_env)
except ImportError:
    pass

from intent_parser import parse_query

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="ShopSense NLP Service", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_MODEL_NAME = os.getenv("EMBEDDING_MODEL", "sentence-transformers/msmarco-bert-base-dot-v5")
_DEVICE = os.getenv("DEVICE", "cpu")

_embedding_pipeline = None
_image_pipeline = None
_cross_encoder = None


# ─── Lazy loaders ─────────────────────────────────────────────────────────────
def get_pipeline():
    global _embedding_pipeline
    if _embedding_pipeline is None:
        from embedding_pipeline import EmbeddingPipeline
        _embedding_pipeline = EmbeddingPipeline(model_name=_MODEL_NAME, device=_DEVICE)
    return _embedding_pipeline


def get_image_pipeline():
    global _image_pipeline
    if _image_pipeline is None:
        from image_embeddings import ImageEmbeddingPipeline
        model = os.getenv("IMAGE_MODEL", "openai/clip-vit-base-patch32")
        _image_pipeline = ImageEmbeddingPipeline(model_name=model, device=_DEVICE)
    return _image_pipeline


def get_cross_encoder():
    global _cross_encoder
    if _cross_encoder is None:
        from sentence_transformers import CrossEncoder
        model = os.getenv("CROSS_ENCODER_MODEL", "cross-encoder/ms-marco-MiniLM-L-6-v2")
        logger.info(f"Loading cross-encoder: {model}")
        _cross_encoder = CrossEncoder(model, device=_DEVICE)
        logger.info("✅ Cross-encoder loaded")
    return _cross_encoder


# ─── Pydantic models ───────────────────────────────────────────────────────────
class ParseRequest(BaseModel):
    query: str

class EmbedRequest(BaseModel):
    text: str
    normalize: bool = True

class RerankRequest(BaseModel):
    query: str
    products: List[Dict[str, Any]]
    top_k: int = Field(20, le=200)

class MultimodalRequest(BaseModel):
    query: str = ""
    image_base64: Optional[str] = None
    image_url: Optional[str] = None
    products: List[Dict[str, Any]]
    top_k: int = Field(20, le=100)


# ─── Health ────────────────────────────────────────────────────────────────────
@app.get("/health")
async def health():
    return {"status": "healthy", "model": _MODEL_NAME, "model_loaded": _embedding_pipeline is not None}


# ─── Parse ─────────────────────────────────────────────────────────────────────
@app.post("/parse")
async def parse(req: ParseRequest):
    if not req.query.strip():
        raise HTTPException(400, "Query cannot be empty")
    try:
        parsed = parse_query(req.query)
        pipeline = get_pipeline()
        embedding = pipeline.embed_text(parsed['cleaned_query'] or req.query, is_query=True)
        return {
            "parsed": parsed,
            "embedding": embedding.tolist() if embedding is not None else [],
            "model": _MODEL_NAME,
        }
    except Exception as e:
        logger.error(f"Parse error: {e}")
        raise HTTPException(500, f"Parse failed: {e}")


# ─── Embed ─────────────────────────────────────────────────────────────────────
@app.post("/embed")
async def embed(req: EmbedRequest):
    if not req.text.strip():
        raise HTTPException(400, "Text cannot be empty")
    try:
        emb = get_pipeline().embed_text(req.text, normalize=req.normalize)
        return {"embedding": emb.tolist(), "model": _MODEL_NAME, "dimension": len(emb)}
    except Exception as e:
        raise HTTPException(500, f"Embedding failed: {e}")


# ─── Rerank ────────────────────────────────────────────────────────────────────
@app.post("/rerank")
async def rerank(req: RerankRequest):
    """Cross-encoder reranking — returns normalized scores (sigmoid)."""
    if not req.products:
        return {"reranked_products": []}
    try:
        ce = get_cross_encoder()
        # Include brand + site_name so brand-specific intent (e.g. "men's jacket from Oxford")
        # gets semantic signal. Cross-encoder sees richer context.
        pairs = [
            (
                req.query,
                f"{p.get('title', '')} | "
                f"brand: {p.get('brand', '')} | "
                f"store: {p.get('site_name', '')} | "
                f"category: {p.get('category', '')} | "
                f"{p.get('description', '')[:200]}"
            )
            for p in req.products
        ]
        raw_scores = ce.predict(pairs)

        # Normalize scores via sigmoid → [0, 1]. Cross-encoder raw scores are logits.
        # Sigmoid preserves absolute signal strength (unlike min-max or rank).
        scores = 1 / (1 + np.exp(-np.array(raw_scores)))

        # Pair each product with both its sigmoid and raw score
        scored = sorted(
            zip(req.products, scores, raw_scores),
            key=lambda x: float(x[1]),
            reverse=True,
        )
        top = [dict(p, _crossEncoderScore=float(s), _rawScore=float(raw))
               for p, s, raw in scored[:req.top_k]]
        return {"reranked_products": top}
    except Exception as e:
        logger.error(f"Rerank error: {e}")
        raise HTTPException(500, f"Reranking failed: {e}")


# ─── CLIP zero-shot image type (constrains Mongo retrieval on image-only search) ─
# Prompts are matched to server-side $text strings (VISUAL_PRIMARY_MONGO_TEXT in server.js).
CLIP_VISUAL_CLASSES = [
    ("sofa_seating", "a photo of a sofa couch sectional or upholstered living room seating"),
    ("chair", "a photo of a chair stool or armchair"),
    ("bed", "a photo of a bed mattress or bedroom furniture"),
    ("table_desk", "a photo of a table desk dining table or coffee table"),
    ("laptop", "a photo of a laptop notebook computer including a gaming laptop"),
    ("phone", "a photo of a smartphone mobile phone"),
    ("tv_monitor", "a photo of a television TV or computer monitor"),
    ("headphones", "a photo of headphones earbuds or headset"),
    ("watch", "a photo of a wristwatch or smartwatch"),
    ("bag", "a photo of a handbag backpack purse or wallet"),
    ("shoes", "a photo of shoes sneakers boots sandals or footwear"),
    ("clothing", "a photo of clothing dress shirt pants outfit fashion worn on a person"),
    ("beauty", "a photo of cosmetics makeup perfume lipstick or beauty products"),
    ("kitchen", "a photo of kitchenware cookware appliance pots pans dishes blender"),
    ("home_decor", "a photo of small home decor cushion cover pillow throw rug lamp curtain vase"),
    ("jewelry", "a photo of jewelry necklace ring earrings bracelet bangle"),
    ("sports", "a photo of sports fitness equipment athletic gear bicycle gym"),
    ("toys", "a photo of toys games dolls or children's products"),
]

_prompt_embed_matrix = None
_prompt_embed_labels = None


def _visual_prompt_matrix(ip):
    global _prompt_embed_matrix, _prompt_embed_labels
    if _prompt_embed_matrix is not None:
        return _prompt_embed_matrix, _prompt_embed_labels
    prompts = [p for _, p in CLIP_VISUAL_CLASSES]
    _prompt_embed_labels = [lid for lid, _ in CLIP_VISUAL_CLASSES]
    mat = ip.embed_texts_batch(prompts)
    if mat is None:
        return None, None
    _prompt_embed_matrix = mat
    return _prompt_embed_matrix, _prompt_embed_labels


class ClassifyImageRequest(BaseModel):
    image_base64: Optional[str] = None


@app.post("/multimodal/classify")
async def multimodal_classify(req: ClassifyImageRequest):
    """
    Zero-shot CLIP: compare the reference image to fixed text prompts.
    Used by Node to restrict candidate products to the inferred product family.
    """
    if not req.image_base64 or not str(req.image_base64).strip():
        raise HTTPException(400, "image_base64 required")
    raw = str(req.image_base64).strip()
    if "," in raw and "base64" in raw:
        raw = raw.split(",", 1)[1]
    try:
        img_bytes = base64.b64decode(raw)
    except Exception:
        raise HTTPException(400, "invalid base64")
    ip = get_image_pipeline()
    img_emb = ip.embed_image(img_bytes)
    if img_emb is None:
        return {"top": [], "primary": None}
    mat, labels = _visual_prompt_matrix(ip)
    if mat is None or not labels:
        return {"top": [], "primary": None}
    sims = (mat @ img_emb).astype(np.float64)
    order = np.argsort(-sims)
    top = [{"id": labels[int(i)], "score": float(sims[int(i)])} for i in order[:8]]
    best_i = int(order[0])
    second_i = int(order[1]) if len(order) > 1 else best_i
    best = float(sims[best_i])
    second = float(sims[second_i])
    margin = best - second if len(order) > 1 else 1.0
    primary = None
    # Confident enough to narrow retrieval; thresholds are conservative for mixed scenes.
    if best >= 0.185 and (margin >= 0.018 or best >= 0.265):
        primary = {"id": labels[best_i], "score": best, "margin": margin}
    return {"top": top, "primary": primary}


# ─── Multimodal Search ─────────────────────────────────────────────────────────
@app.post("/multimodal/search")
async def multimodal_search(req: MultimodalRequest):
    """
    Unified image + text search using CLIP for both modalities.

    Key design decisions:
    - CLIP text encoder (not MSMARCO) for text queries — keeps text and image
      embeddings in the same vector space for meaningful cosine similarity.
    - Concurrent image downloading with LRU cache to avoid re-fetching.
    - When only an image is provided (no text), pure visual similarity.
    - When both are provided, 65% image + 35% CLIP-text fusion.
    """
    if not req.products:
        return {"results": [], "products": [], "total": 0}

    try:
        ip = get_image_pipeline()

        # 1. Encode reference image
        ref_img_emb = None
        if req.image_base64:
            raw = req.image_base64.strip()
            if "," in raw and "base64" in raw:
                raw = raw.split(",", 1)[1]
            try:
                img_bytes = base64.b64decode(raw)
                ref_img_emb = ip.embed_image(img_bytes)
            except Exception as e:
                logger.warning(f"Image decode failed: {e}")
        elif req.image_url:
            try:
                ref_img_emb = ip.embed_image(req.image_url)
            except Exception as e:
                logger.warning(f"Image URL embed failed: {e}")

        # 2. Encode text query using CLIP's text encoder (same space as images)
        q_text = req.query.strip()
        clip_text_emb = None
        if q_text:
            clip_text_emb = ip.embed_text(q_text)

        # 3. Batch-embed product images concurrently (needed for visual match and/or CLIP text↔image)
        img_urls = []
        for i, product in enumerate(req.products):
            url = product.get('image') or product.get('imageUrl') or product.get('image_url')
            if url:
                img_urls.append((i, url))

        prod_img_embs = {}
        need_prod_imgs = (ref_img_emb is not None or clip_text_emb is not None) and bool(img_urls)
        if need_prod_imgs:
            batch_results = ip.embed_images_batch(
                [url for _, url in img_urls],
                max_workers=6,
            )
            for batch_idx, emb in batch_results.items():
                original_idx = img_urls[batch_idx][0]
                prod_img_embs[original_idx] = emb

        # 4. Score each product
        scored = []
        for i, product in enumerate(req.products):
            img_sim = 0.0
            text_sim = 0.0

            # Image-to-image similarity
            if ref_img_emb is not None and i in prod_img_embs and prod_img_embs[i] is not None:
                img_sim = float(np.dot(ref_img_emb, prod_img_embs[i]))

            # CLIP text-to-image similarity (text query matches product image)
            if clip_text_emb is not None and i in prod_img_embs and prod_img_embs[i] is not None:
                text_sim = float(np.dot(clip_text_emb, prod_img_embs[i]))
            elif clip_text_emb is not None:
                prod_text = f"{product.get('title', '')} {product.get('category', '')}"
                prod_text_emb = ip.embed_text(prod_text)
                if prod_text_emb is not None:
                    text_sim = float(np.dot(clip_text_emb, prod_text_emb))

            # Fuse scores
            if ref_img_emb is not None and clip_text_emb is not None:
                final = 0.65 * img_sim + 0.35 * text_sim
            elif ref_img_emb is not None:
                final = img_sim
            else:
                final = text_sim

            scored.append({
                **product,
                "_multimodalScore": final,
                "_textSimilarity": text_sim,
                "_imageSimilarity": img_sim,
            })

        scored.sort(key=lambda x: x.get("_multimodalScore", 0), reverse=True)
        top = scored[:req.top_k]
        return {"results": top, "products": top, "total": len(top)}

    except Exception as e:
        logger.error(f"Multimodal search error: {e}")
        raise HTTPException(500, f"Multimodal search failed: {e}")


@app.get("/")
async def root():
    return {"service": "ShopSense NLP", "version": "1.0.0", "status": "running"}


if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("NLP_SERVICE_PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port, reload=False)
