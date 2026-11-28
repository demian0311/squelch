// Squelch's entry point into ggmorse (ggerganov/ggmorse, MIT, vendored at 7b4822a): 4 kHz audio in, decoded
// Morse characters out. Pitch and speed are found by ggmorse itself.
#include "ggmorse/ggmorse.h"

#include <cstring>
#include <vector>

struct sq_morse {
    GGMorse morse;
    std::vector<float> buf;
    size_t pos = 0;
    sq_morse()
        : morse(GGMorse::Parameters{GGMorse::kBaseSampleRate, GGMorse::kBaseSampleRate, GGMorse::kDefaultSamplesPerFrame,
                                    GGMORSE_SAMPLE_FORMAT_F32, GGMORSE_SAMPLE_FORMAT_F32}) {
        morse.setParametersDecode(GGMorse::getDefaultParametersDecode());
    }
};

extern "C" {

sq_morse* sq_morse_new(void) { return new sq_morse(); }

void sq_morse_free(sq_morse* h) { delete h; }

/// Adds `n` samples at 4 kHz; writes up to `max` decoded characters to `out` and returns how many.
int sq_morse_push(sq_morse* h, const float* s, int n, char* out, int max) {
    h->buf.insert(h->buf.end(), s, s + n);
    h->morse.decode([h](void* data, uint32_t nMaxBytes) -> uint32_t {
        size_t want = nMaxBytes / sizeof(float);
        if (h->buf.size() - h->pos < want) return 0;
        std::memcpy(data, h->buf.data() + h->pos, nMaxBytes);
        h->pos += want;
        return nMaxBytes;
    });
    // keep only what ggmorse has not read yet
    h->buf.erase(h->buf.begin(), h->buf.begin() + h->pos);
    h->pos = 0;
    GGMorse::TxRx rx;
    h->morse.takeRxData(rx);
    int k = 0;
    for (auto c : rx) {
        if (k < max) out[k++] = (char)c;
    }
    return k;
}

/// ggmorse's current estimate of the tone (Hz) and the speed (words per minute).
void sq_morse_stats(const sq_morse* h, float* pitch_hz, float* wpm) {
    const auto& st = h->morse.getStatistics();
    *pitch_hz = st.estimatedPitch_Hz;
    *wpm = st.estimatedSpeed_wpm;
}

}
