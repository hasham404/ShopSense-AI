"""
ShopSense - Embedding Pipeline
Wraps sentence-transformers for text embedding with query/passage asymmetry.
"""

import numpy as np
import logging
from typing import List, Optional, Union

logger = logging.getLogger(__name__)


class EmbeddingPipeline:
    def __init__(
        self,
        model_name: str = "sentence-transformers/msmarco-bert-base-dot-v5",
        device: str = "cpu",
        use_instructor: bool = False,
    ):
        self.model_name = model_name
        self.device = device
        self._model = None

    def _load(self):
        if self._model is None:
            from sentence_transformers import SentenceTransformer
            logger.info(f"Loading embedding model: {self.model_name}")
            self._model = SentenceTransformer(self.model_name, device=self.device)
            logger.info(f"✅ Model loaded (dim={self._model.get_sentence_embedding_dimension()})")

    def embed_text(self, text: str, normalize: bool = True, is_query: bool = True) -> Optional[np.ndarray]:
        if not text or not text.strip():
            return None
        self._load()
        try:
            emb = self._model.encode(text.strip(), normalize_embeddings=normalize, convert_to_numpy=True)
            return emb.astype(np.float32)
        except Exception as e:
            logger.error(f"embed_text failed: {e}")
            return None

    def embed_batch(
        self,
        texts: List[str],
        normalize: bool = True,
        batch_size: int = 32,
        show_progress: bool = False,
    ) -> np.ndarray:
        self._load()
        valid = [t.strip() for t in texts if t and t.strip()]
        if not valid:
            return np.array([])
        embs = self._model.encode(
            valid,
            normalize_embeddings=normalize,
            batch_size=batch_size,
            show_progress_bar=show_progress,
            convert_to_numpy=True,
        )
        return embs.astype(np.float32)
