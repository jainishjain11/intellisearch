from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


class TokenizerAdapter:
    def __init__(self, tokenizer):
        self.tokenizer = tokenizer

    def encode(self, text, add_special_tokens=True, verbose=False):
        return self.tokenizer.encode(text, add_special_tokens=add_special_tokens).ids

    def decode(self, ids):
        return self.tokenizer.decode(ids)

    def num_special_tokens_to_add(self):
        return self.tokenizer.num_special_tokens_to_add(False)


class MiniLM:
    max_seq_length = 256

    def __init__(self, directory):
        path = Path(directory)
        tokenizer = Tokenizer.from_file(str(path / "tokenizer.json"))
        tokenizer.no_truncation()
        tokenizer.no_padding()
        self.tokenizer = TokenizerAdapter(tokenizer)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        self.session = ort.InferenceSession(str(path / "model.onnx"), options, providers=["CPUExecutionProvider"])
        self.inputs = {parameter.name for parameter in self.session.get_inputs()}

    def encode(self, texts, batch_size=16, normalize_embeddings=True):
        # Process one sentence at a time to bound peak activation memory.
        vectors = []
        for text in texts:
            encoded = self.tokenizer.tokenizer.encode(text)
            ids = np.asarray([encoded.ids[:self.max_seq_length]], dtype=np.int64)
            inputs = {
                "input_ids": ids,
                "attention_mask": np.ones_like(ids),
                "token_type_ids": np.asarray([encoded.type_ids[:self.max_seq_length]], dtype=np.int64),
            }
            tokens, *_ = self.session.run(None, {key: inputs[key] for key in self.inputs})
            pooled = tokens[0].mean(axis=0)
            if normalize_embeddings:
                pooled /= max(np.linalg.norm(pooled), 1e-12)
            vectors.append(pooled)
        return vectors
