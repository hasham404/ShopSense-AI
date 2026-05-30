"""
ShopSense - Image Embedding Pipeline (CLIP)

Uses CLIP for unified text-image embedding space so that text queries and
uploaded images are directly comparable via cosine similarity.
Includes an LRU cache for product image embeddings to avoid re-downloading.
"""

import io
import hashlib
import logging
import threading
import numpy as np
from typing import Optional, Union, Dict
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed

logger = logging.getLogger(__name__)

_IMG_CACHE_MAX = 2000


class ImageEmbeddingPipeline:
    def __init__(self, model_name: str = "openai/clip-vit-base-patch32", device: str = "cpu"):
        self.model_name = model_name
        self.device = device
        self._processor = None
        self._model = None
        self._img_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._init_lock = threading.Lock()
        self._forward_lock = threading.Lock()

    def _load(self):
        if self._model is not None:
            return
        with self._init_lock:
            if self._model is not None:
                return
            from transformers import CLIPProcessor, CLIPModel
            import torch
            logger.info(f"Loading CLIP model: {self.model_name}")
            self._processor = CLIPProcessor.from_pretrained(self.model_name)
            self._model = CLIPModel.from_pretrained(self.model_name).to(self.device)
            self._model.eval()
            logger.info("✅ CLIP model loaded")

    def _to_pil(self, source: Union[str, bytes]):
        from PIL import Image
        if isinstance(source, bytes):
            return Image.open(io.BytesIO(source)).convert("RGB")
        elif isinstance(source, str) and (source.startswith("http://") or source.startswith("https://")):
            import requests
            r = requests.get(source, timeout=8, headers={"User-Agent": "Mozilla/5.0"})
            r.raise_for_status()
            return Image.open(io.BytesIO(r.content)).convert("RGB")
        else:
            return Image.open(source).convert("RGB")

    def _cache_key(self, source: Union[str, bytes]) -> str:
        if isinstance(source, bytes):
            return hashlib.md5(source).hexdigest()
        return hashlib.md5(source.encode()).hexdigest()

    def _put_cache(self, key: str, emb: np.ndarray):
        self._img_cache[key] = emb
        if len(self._img_cache) > _IMG_CACHE_MAX:
            self._img_cache.popitem(last=False)

    def embed_image(self, source: Union[str, bytes]) -> Optional[np.ndarray]:
        self._load()
        cache_key = self._cache_key(source)
        if cache_key in self._img_cache:
            self._img_cache.move_to_end(cache_key)
            return self._img_cache[cache_key]
        try:
            import torch
            img = self._to_pil(source)
            with self._forward_lock:
                inputs = self._processor(images=img, return_tensors="pt").to(self.device)
                with torch.no_grad():
                    emb = self._model.get_image_features(**inputs)
                    emb = emb / emb.norm(dim=-1, keepdim=True)
                result = emb.cpu().numpy().astype(np.float32).flatten()
            self._put_cache(cache_key, result)
            return result
        except Exception as e:
            logger.warning(f"Image embed failed for {str(source)[:80]}: {e}")
            return None

    def embed_text(self, text: str) -> Optional[np.ndarray]:
        """CLIP text embedding — keeps text and image in the same vector space."""
        self._load()
        try:
            import torch
            with self._forward_lock:
                inputs = self._processor(text=[text], return_tensors="pt", padding=True, truncation=True).to(self.device)
                with torch.no_grad():
                    emb = self._model.get_text_features(**inputs)
                    emb = emb / emb.norm(dim=-1, keepdim=True)
                return emb.cpu().numpy().astype(np.float32).flatten()
        except Exception as e:
            logger.warning(f"CLIP text embed failed: {e}")
            return None

    def embed_images_batch(self, sources: list, max_workers: int = 6) -> Dict[int, Optional[np.ndarray]]:
        """Embed multiple images concurrently. Returns {index: embedding_or_None}."""
        results: Dict[int, Optional[np.ndarray]] = {}

        def _download(idx_src):
            idx, src = idx_src
            return idx, self.embed_image(src)

        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = {pool.submit(_download, (i, s)): i for i, s in enumerate(sources)}
            for future in as_completed(futures):
                try:
                    idx, emb = future.result()
                    results[idx] = emb
                except Exception:
                    results[futures[future]] = None
        return results

    def embed_texts_batch(self, texts: list) -> Optional[np.ndarray]:
        """Encode multiple CLIP text prompts at once. Returns (n, dim) L2-normalized rows."""
        if not texts:
            return None
        self._load()
        try:
            import torch
            with self._forward_lock:
                inputs = self._processor(
                    text=list(texts),
                    return_tensors="pt",
                    padding=True,
                    truncation=True,
                ).to(self.device)
                with torch.no_grad():
                    emb = self._model.get_text_features(**inputs)
                    emb = emb / emb.norm(dim=-1, keepdim=True)
                return emb.cpu().numpy().astype(np.float32)
        except Exception as e:
            logger.warning(f"CLIP batch text embed failed: {e}")
            return None
