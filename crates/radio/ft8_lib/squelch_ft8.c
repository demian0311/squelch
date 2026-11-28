// Squelch's entry point into ft8_lib: one slot of 12 kHz audio in (FT8 15 s, FT4 7.5 s), decoded messages out.
// The loop is ft8_lib's demo/decode_ft8.c `decode`, with its callsign table moved into a handle.
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <ft8/decode.h>
#include <ft8/message.h>
#include <common/monitor.h>

#define HASH_SIZE 256
#define MAX_CANDIDATES 140
#define MIN_SCORE 10
#define LDPC_ITERATIONS 25
#define MAX_DECODED 50
// a callsign heard only as a hash is forgotten after this many slots
#define HASH_MAX_AGE 10

typedef struct
{
    char callsign[12];
    uint32_t hash; // top 8 bits: age in slots; low 22: the hash
} hash_entry;

typedef struct
{
    monitor_t mon;
    hash_entry table[HASH_SIZE];
} sq_ft8;

typedef struct
{
    float score;
    float dt;
    float hz;
    char text[FTX_MAX_MESSAGE_LENGTH];
} sq_ft8_msg;

// ft8_lib's hash callbacks carry no context; the handle in use is this thread's
static _Thread_local sq_ft8* current;

static bool lookup(ftx_callsign_hash_type_t type, uint32_t hash, char* callsign)
{
    uint8_t shift = (type == FTX_CALLSIGN_HASH_10_BITS) ? 12 : (type == FTX_CALLSIGN_HASH_12_BITS ? 10 : 0);
    uint16_t hash10 = (hash >> (12 - shift)) & 0x3FFu;
    int i = (hash10 * 23) % HASH_SIZE;
    for (int n = 0; n < HASH_SIZE && current->table[i].callsign[0] != '\0'; ++n)
    {
        if (((current->table[i].hash & 0x3FFFFFu) >> shift) == hash)
        {
            strcpy(callsign, current->table[i].callsign);
            return true;
        }
        i = (i + 1) % HASH_SIZE;
    }
    callsign[0] = '\0';
    return false;
}

static void save(const char* callsign, uint32_t hash)
{
    uint16_t hash10 = (hash >> 12) & 0x3FFu;
    int i = (hash10 * 23) % HASH_SIZE;
    for (int n = 0; n < HASH_SIZE; ++n)
    {
        hash_entry* e = &current->table[i];
        if (e->callsign[0] == '\0')
        {
            strncpy(e->callsign, callsign, 11);
            e->callsign[11] = '\0';
            e->hash = hash;
            return;
        }
        if ((e->hash & 0x3FFFFFu) == hash && strcmp(e->callsign, callsign) == 0)
        {
            e->hash &= 0x3FFFFFu;
            return;
        }
        i = (i + 1) % HASH_SIZE;
    }
}

static void age(sq_ft8* h)
{
    for (int i = 0; i < HASH_SIZE; ++i)
    {
        hash_entry* e = &h->table[i];
        if (e->callsign[0] == '\0')
            continue;
        uint8_t a = (uint8_t)(e->hash >> 24);
        if (a > HASH_MAX_AGE)
        {
            e->callsign[0] = '\0';
            e->hash = 0;
        }
        else
            e->hash = (((uint32_t)a + 1u) << 24) | (e->hash & 0x3FFFFFu);
    }
}

static const ftx_callsign_hash_interface_t hash_if = { .lookup_hash = lookup, .save_hash = save };

/// `ft4`: decode FT4 (7.5 s slots) instead of FT8.
sq_ft8* sq_ft8_new(int ft4)
{
    sq_ft8* h = calloc(1, sizeof(sq_ft8));
    monitor_config_t cfg = {
        .f_min = 200,
        .f_max = 3000,
        .sample_rate = 12000,
        .time_osr = 2,
        .freq_osr = 2,
        .protocol = ft4 ? FTX_PROTOCOL_FT4 : FTX_PROTOCOL_FT8,
    };
    monitor_init(&h->mon, &cfg);
    return h;
}

void sq_ft8_free(sq_ft8* h)
{
    monitor_free(&h->mon);
    free(h);
}

/// Decodes one slot: `n` samples at 12 kHz from the slot's start. Writes at most `max` messages to `out`.
int sq_ft8_decode(sq_ft8* h, const float* samples, int n, sq_ft8_msg* out, int max)
{
    current = h;
    monitor_t* mon = &h->mon;
    monitor_reset(mon);
    for (int pos = 0; pos + mon->block_size <= n; pos += mon->block_size)
        monitor_process(mon, samples + pos);

    const ftx_waterfall_t* wf = &mon->wf;
    ftx_candidate_t cands[MAX_CANDIDATES];
    int num = ftx_find_candidates(wf, MAX_CANDIDATES, cands, MIN_SCORE);

    ftx_message_t decoded[MAX_DECODED];
    bool used[MAX_DECODED] = { false };
    int count = 0;
    for (int c = 0; c < num && count < max; ++c)
    {
        const ftx_candidate_t* cand = &cands[c];
        ftx_message_t msg;
        ftx_decode_status_t status;
        if (!ftx_decode_candidate(wf, cand, LDPC_ITERATIONS, &msg, &status))
            continue;
        // the same message is often found at neighbouring offsets
        int i = msg.hash % MAX_DECODED;
        bool dup = false;
        int tries = 0;
        while (used[i] && tries++ < MAX_DECODED)
        {
            if (decoded[i].hash == msg.hash && memcmp(decoded[i].payload, msg.payload, sizeof msg.payload) == 0)
            {
                dup = true;
                break;
            }
            i = (i + 1) % MAX_DECODED;
        }
        if (dup || used[i])
            continue;
        used[i] = true;
        decoded[i] = msg;

        sq_ft8_msg* d = &out[count++];
        ftx_message_offsets_t offsets;
        if (ftx_message_decode(&msg, &hash_if, d->text, &offsets) != FTX_MESSAGE_RC_OK)
        {
            --count;
            continue;
        }
        d->score = cand->score;
        d->hz = (mon->min_bin + cand->freq_offset + (float)cand->freq_sub / wf->freq_osr) / mon->symbol_period;
        d->dt = (cand->time_offset + (float)cand->time_sub / wf->time_osr) * mon->symbol_period;
    }
    age(h);
    current = NULL;
    return count;
}
