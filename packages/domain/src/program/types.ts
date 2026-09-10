/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/battle.json`.
 */
export type Battle = {
  "address": "GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB",
  "metadata": {
    "name": "battle",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Creator Battle Markets — modell-verankerter CPMM auf TikTok-LIVE-Battles, LP-Vault als Gegenpartei"
  },
  "instructions": [
    {
      "name": "buy",
      "discriminator": [
        102,
        6,
        61,
        18,
        1,
        218,
        235,
        234
      ],
      "accounts": [
        {
          "name": "authority",
          "docs": [
            "Owner selbst oder der Session-Key; zahlt Rent für eine neue Position und die Tx-Gebühr."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "session",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "feeVault",
          "writable": true
        },
        {
          "name": "treasuryUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "gross",
          "type": "u64"
        },
        {
          "name": "minSharesOut",
          "type": "u64"
        },
        {
          "name": "tickId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "buyWithTick",
      "docs": [
        "Kauf mit signiertem Oracle-Tick (PLAN.md §13); Ed25519-Instruction über die Tick-Bytes direkt davor."
      ],
      "discriminator": [
        163,
        110,
        30,
        242,
        227,
        67,
        91,
        73
      ],
      "accounts": [
        {
          "name": "trade",
          "accounts": [
            {
              "name": "authority",
              "docs": [
                "Owner selbst oder der Session-Key; zahlt Rent für eine neue Position und die Tx-Gebühr."
              ],
              "writable": true,
              "signer": true
            },
            {
              "name": "owner"
            },
            {
              "name": "session",
              "writable": true,
              "optional": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      115,
                      101,
                      115,
                      115,
                      105,
                      111,
                      110
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "owner"
                  },
                  {
                    "kind": "account",
                    "path": "authority"
                  }
                ]
              }
            },
            {
              "name": "config",
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      99,
                      111,
                      110,
                      102,
                      105,
                      103
                    ]
                  }
                ]
              }
            },
            {
              "name": "lpVault",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      108,
                      112,
                      95,
                      118,
                      97,
                      117,
                      108,
                      116
                    ]
                  }
                ]
              }
            },
            {
              "name": "market",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      109,
                      97,
                      114,
                      107,
                      101,
                      116
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "market.battleId",
                    "account": "market"
                  }
                ]
              }
            },
            {
              "name": "position",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      112,
                      111,
                      115,
                      105,
                      116,
                      105,
                      111,
                      110
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "market"
                  },
                  {
                    "kind": "account",
                    "path": "owner"
                  }
                ]
              }
            },
            {
              "name": "ownerUsdc",
              "writable": true
            },
            {
              "name": "collateralVault",
              "writable": true
            },
            {
              "name": "liquidityVault",
              "writable": true
            },
            {
              "name": "feeVault",
              "writable": true
            },
            {
              "name": "treasuryUsdc",
              "writable": true
            },
            {
              "name": "tokenProgram",
              "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            },
            {
              "name": "systemProgram",
              "address": "11111111111111111111111111111111"
            }
          ]
        },
        {
          "name": "instructionsSysvar"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "gross",
          "type": "u64"
        },
        {
          "name": "minSharesOut",
          "type": "u64"
        },
        {
          "name": "tick",
          "type": {
            "defined": {
              "name": "signedTick"
            }
          }
        }
      ]
    },
    {
      "name": "claim",
      "discriminator": [
        62,
        198,
        214,
        193,
        213,
        159,
        108,
        210
      ],
      "accounts": [
        {
          "name": "cranker",
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "rentPayer",
          "writable": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "claimCreator",
      "docs": [
        "Besitzer holt das Guthaben seines Creator-Kontos ab."
      ],
      "discriminator": [
        231,
        240,
        197,
        249,
        244,
        10,
        21,
        59
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "creator",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "creatorVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "tiktokUserId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "claimLpFees",
      "discriminator": [
        72,
        86,
        212,
        142,
        60,
        38,
        74,
        75
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "lpPosition"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "lpPosition",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "feeVault",
          "writable": true
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "closeMarket",
      "docs": [
        "Markt-Konto schließen, Rent-Pfand an den Keeper (PLAN §14.7): abgeschlossen, abgeholt, gutgeschrieben."
      ],
      "discriminator": [
        88,
        154,
        248,
        186,
        48,
        14,
        123,
        244
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "createSession",
      "discriminator": [
        242,
        193,
        143,
        179,
        150,
        25,
        122,
        227
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "sessionKey"
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "sessionKey"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "expiresTs",
          "type": "i64"
        },
        {
          "name": "maxSpendUsd",
          "type": "u64"
        }
      ]
    },
    {
      "name": "creditCreators",
      "docs": [
        "Nach Resolve/Void: Creator-Anteile des Markts in die Creator-Konten überweisen (Keeper, idempotent)."
      ],
      "discriminator": [
        242,
        159,
        46,
        93,
        204,
        152,
        159,
        52
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "creatorA",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market.creatorA",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "creatorAVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.creatorA",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "creatorB",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "market.creatorB",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "creatorBVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.creatorB",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "depositLp",
      "discriminator": [
        83,
        107,
        16,
        26,
        26,
        20,
        130,
        56
      ],
      "accounts": [
        {
          "name": "depositor",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "lpPosition",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "depositor"
              }
            ]
          }
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "feeVault",
          "writable": true
        },
        {
          "name": "depositorUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        },
        {
          "name": "minSharesOut",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "treasuryUsdc",
          "docs": [
            "Treasury = ATA der Config-PDA, nie eine Nutzer-Wallet (Gotcha 2040 aus Stock-Comparison)."
          ]
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "protocolFeeShareBps",
          "type": "u16"
        },
        {
          "name": "feeBaseBps",
          "type": "u16"
        },
        {
          "name": "feeRampBps",
          "type": "u16"
        },
        {
          "name": "eMaxBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "initLpVault",
      "discriminator": [
        40,
        247,
        24,
        8,
        152,
        98,
        18,
        220
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "liquidityVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  108,
                  105,
                  113,
                  117,
                  105,
                  100,
                  105,
                  116,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "collateralVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  99,
                  111,
                  108,
                  108,
                  97,
                  116,
                  101,
                  114,
                  97,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "feeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  102,
                  101,
                  101,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "lpVaultParams"
            }
          }
        }
      ]
    },
    {
      "name": "openMarket",
      "discriminator": [
        116,
        19,
        123,
        75,
        217,
        244,
        69,
        44
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "params.battleId"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "openMarketParams"
            }
          }
        }
      ]
    },
    {
      "name": "postTick",
      "discriminator": [
        215,
        117,
        86,
        212,
        202,
        224,
        132,
        196
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "payload",
          "type": {
            "defined": {
              "name": "tickPayload"
            }
          }
        }
      ]
    },
    {
      "name": "resolve",
      "discriminator": [
        246,
        150,
        236,
        206,
        108,
        63,
        58,
        10
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "winner",
          "type": "u8"
        },
        {
          "name": "scoreA",
          "type": "u64"
        },
        {
          "name": "scoreB",
          "type": "u64"
        },
        {
          "name": "endMs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "revokeSession",
      "discriminator": [
        86,
        92,
        198,
        120,
        144,
        2,
        7,
        194
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "session"
          ]
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "session.sessionKey",
                "account": "session"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "sell",
      "discriminator": [
        51,
        230,
        133,
        164,
        1,
        127,
        131,
        173
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "owner"
        },
        {
          "name": "session",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "market"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "feeVault",
          "writable": true
        },
        {
          "name": "treasuryUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "shares",
          "type": "u64"
        },
        {
          "name": "minAmountOut",
          "type": "u64"
        },
        {
          "name": "tickId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "sellWithTick",
      "discriminator": [
        170,
        111,
        255,
        142,
        59,
        175,
        124,
        56
      ],
      "accounts": [
        {
          "name": "trade",
          "accounts": [
            {
              "name": "authority",
              "writable": true,
              "signer": true
            },
            {
              "name": "owner"
            },
            {
              "name": "session",
              "writable": true,
              "optional": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      115,
                      101,
                      115,
                      115,
                      105,
                      111,
                      110
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "owner"
                  },
                  {
                    "kind": "account",
                    "path": "authority"
                  }
                ]
              }
            },
            {
              "name": "config",
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      99,
                      111,
                      110,
                      102,
                      105,
                      103
                    ]
                  }
                ]
              }
            },
            {
              "name": "lpVault",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      108,
                      112,
                      95,
                      118,
                      97,
                      117,
                      108,
                      116
                    ]
                  }
                ]
              }
            },
            {
              "name": "market",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      109,
                      97,
                      114,
                      107,
                      101,
                      116
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "market.battleId",
                    "account": "market"
                  }
                ]
              }
            },
            {
              "name": "position",
              "writable": true,
              "pda": {
                "seeds": [
                  {
                    "kind": "const",
                    "value": [
                      112,
                      111,
                      115,
                      105,
                      116,
                      105,
                      111,
                      110
                    ]
                  },
                  {
                    "kind": "account",
                    "path": "market"
                  },
                  {
                    "kind": "account",
                    "path": "owner"
                  }
                ]
              }
            },
            {
              "name": "ownerUsdc",
              "writable": true
            },
            {
              "name": "collateralVault",
              "writable": true
            },
            {
              "name": "liquidityVault",
              "writable": true
            },
            {
              "name": "feeVault",
              "writable": true
            },
            {
              "name": "treasuryUsdc",
              "writable": true
            },
            {
              "name": "tokenProgram",
              "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            }
          ]
        },
        {
          "name": "instructionsSysvar"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "u8"
        },
        {
          "name": "shares",
          "type": "u64"
        },
        {
          "name": "minAmountOut",
          "type": "u64"
        },
        {
          "name": "tick",
          "type": {
            "defined": {
              "name": "signedTick"
            }
          }
        }
      ]
    },
    {
      "name": "setCreatorOwner",
      "docs": [
        "Nach der Bio-Verifikation: Besitzer-Wallet eines Creators setzen (Keeper; überschreiben nur Admin)."
      ],
      "discriminator": [
        3,
        210,
        181,
        77,
        230,
        29,
        195,
        16
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "creator",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "creatorVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tiktokUserId",
          "type": "u64"
        },
        {
          "name": "owner",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setHalt",
      "discriminator": [
        212,
        192,
        179,
        66,
        23,
        73,
        197,
        15
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "halted",
          "type": "bool"
        }
      ]
    },
    {
      "name": "sweepCreator",
      "docs": [
        "Verfall: 180 Tage nach der letzten Gutschrift geht der Rest an die Treasury (Admin oder Keeper)."
      ],
      "discriminator": [
        177,
        2,
        203,
        115,
        92,
        52,
        36,
        132
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "creator",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "creatorVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  114,
                  101,
                  97,
                  116,
                  111,
                  114,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "tiktokUserId"
              }
            ]
          }
        },
        {
          "name": "treasuryUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "tiktokUserId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "updateConfig",
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "keeperAuthority",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "treasuryUsdc",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "paused",
          "type": {
            "option": "bool"
          }
        },
        {
          "name": "feeBaseBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "feeRampBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "eMaxBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "protocolFeeShareBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "creatorFeeShareBps",
          "type": {
            "option": "u16"
          }
        }
      ]
    },
    {
      "name": "voidMarket",
      "discriminator": [
        243,
        175,
        46,
        124,
        95,
        101,
        39,
        69
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "market.battleId",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "collateralVault",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "reason",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdrawLp",
      "discriminator": [
        225,
        221,
        45,
        211,
        49,
        60,
        51,
        163
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "lpPosition"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "lpVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "lpPosition",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  112,
                  95,
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "liquidityVault",
          "writable": true
        },
        {
          "name": "feeVault",
          "writable": true
        },
        {
          "name": "ownerUsdc",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "shares",
          "type": "u64"
        },
        {
          "name": "minAmountOut",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "creator",
      "discriminator": [
        237,
        37,
        233,
        153,
        165,
        132,
        54,
        103
      ]
    },
    {
      "name": "lpPosition",
      "discriminator": [
        105,
        241,
        37,
        200,
        224,
        2,
        252,
        90
      ]
    },
    {
      "name": "lpVault",
      "discriminator": [
        189,
        45,
        167,
        23,
        91,
        118,
        105,
        190
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    },
    {
      "name": "session",
      "discriminator": [
        243,
        81,
        72,
        115,
        214,
        188,
        72,
        144
      ]
    }
  ],
  "events": [
    {
      "name": "claimed",
      "discriminator": [
        217,
        192,
        123,
        72,
        108,
        150,
        248,
        33
      ]
    },
    {
      "name": "configInitialized",
      "discriminator": [
        181,
        49,
        200,
        156,
        19,
        167,
        178,
        91
      ]
    },
    {
      "name": "creatorClaimed",
      "discriminator": [
        118,
        206,
        30,
        219,
        62,
        164,
        54,
        200
      ]
    },
    {
      "name": "creatorCredited",
      "discriminator": [
        129,
        152,
        18,
        182,
        158,
        17,
        100,
        33
      ]
    },
    {
      "name": "creatorOwnerSet",
      "discriminator": [
        69,
        60,
        183,
        37,
        201,
        70,
        204,
        214
      ]
    },
    {
      "name": "creatorSwept",
      "discriminator": [
        162,
        27,
        81,
        227,
        167,
        161,
        248,
        179
      ]
    },
    {
      "name": "lpDeposited",
      "discriminator": [
        85,
        211,
        184,
        159,
        176,
        224,
        28,
        72
      ]
    },
    {
      "name": "lpFeesClaimed",
      "discriminator": [
        106,
        76,
        240,
        18,
        233,
        91,
        163,
        215
      ]
    },
    {
      "name": "lpVaultInitialized",
      "discriminator": [
        210,
        13,
        220,
        155,
        3,
        239,
        68,
        52
      ]
    },
    {
      "name": "lpWithdrawn",
      "discriminator": [
        188,
        10,
        43,
        60,
        223,
        238,
        51,
        153
      ]
    },
    {
      "name": "marketClosed",
      "discriminator": [
        86,
        91,
        119,
        43,
        94,
        0,
        217,
        113
      ]
    },
    {
      "name": "marketOpened",
      "discriminator": [
        98,
        146,
        98,
        81,
        117,
        211,
        121,
        211
      ]
    },
    {
      "name": "marketResolved",
      "discriminator": [
        89,
        67,
        230,
        95,
        143,
        106,
        199,
        202
      ]
    },
    {
      "name": "marketVoided",
      "discriminator": [
        217,
        12,
        138,
        39,
        108,
        75,
        89,
        26
      ]
    },
    {
      "name": "sessionCreated",
      "discriminator": [
        107,
        111,
        254,
        25,
        21,
        122,
        220,
        225
      ]
    },
    {
      "name": "tickPosted",
      "discriminator": [
        73,
        105,
        190,
        206,
        7,
        244,
        159,
        105
      ]
    },
    {
      "name": "traded",
      "discriminator": [
        225,
        202,
        73,
        175,
        147,
        43,
        160,
        150
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notAuthorized",
      "msg": "Not authorized"
    },
    {
      "code": 6001,
      "name": "paused",
      "msg": "Protocol is paused"
    },
    {
      "code": 6002,
      "name": "mathOverflow",
      "msg": "Math overflow"
    },
    {
      "code": 6003,
      "name": "invalidParam",
      "msg": "Invalid parameter"
    },
    {
      "code": 6004,
      "name": "invalidSide",
      "msg": "Invalid side (1 = A, 2 = B)"
    },
    {
      "code": 6005,
      "name": "marketNotOpen",
      "msg": "Market is not open for trading"
    },
    {
      "code": 6006,
      "name": "marketHalted",
      "msg": "Market is halted by admin"
    },
    {
      "code": 6007,
      "name": "marketFinalized",
      "msg": "Market already finalized"
    },
    {
      "code": 6008,
      "name": "marketNotFinalized",
      "msg": "Market is not finalized yet"
    },
    {
      "code": 6009,
      "name": "staleTick",
      "msg": "Stale tick: the price moved, rebuild the trade"
    },
    {
      "code": 6010,
      "name": "tickNotNewer",
      "msg": "Tick id must increase"
    },
    {
      "code": 6011,
      "name": "tradeTooLarge",
      "msg": "Trade exceeds 10 % of pool depth"
    },
    {
      "code": 6012,
      "name": "exposureCapExceeded",
      "msg": "House exposure cap for this market reached"
    },
    {
      "code": 6013,
      "name": "sharesBelowMinimum",
      "msg": "Slippage: fewer shares than min_shares_out"
    },
    {
      "code": 6014,
      "name": "payoutBelowMinimum",
      "msg": "Slippage: payout below min_amount_out"
    },
    {
      "code": 6015,
      "name": "insufficientShares",
      "msg": "Not enough shares"
    },
    {
      "code": 6016,
      "name": "vaultUtilizationFull",
      "msg": "Vault utilization cap reached"
    },
    {
      "code": 6017,
      "name": "vaultInsolvent",
      "msg": "Vault is insolvent — LP operations blocked"
    },
    {
      "code": 6018,
      "name": "depositTooSmall",
      "msg": "Deposit below minimum"
    },
    {
      "code": 6019,
      "name": "lpLocked",
      "msg": "LP position is still locked"
    },
    {
      "code": 6020,
      "name": "insufficientFreeLiquidity",
      "msg": "Insufficient free liquidity for this withdrawal"
    },
    {
      "code": 6021,
      "name": "nothingToClaim",
      "msg": "Nothing to claim"
    },
    {
      "code": 6022,
      "name": "sessionExpired",
      "msg": "Session expired"
    },
    {
      "code": 6023,
      "name": "sessionSpendExceeded",
      "msg": "Session spend cap exceeded"
    },
    {
      "code": 6024,
      "name": "sessionMismatch",
      "msg": "Session does not match owner or signer"
    },
    {
      "code": 6025,
      "name": "poolDrained",
      "msg": "Pool would be drained"
    },
    {
      "code": 6026,
      "name": "invalidWinner",
      "msg": "Invalid winner"
    },
    {
      "code": 6027,
      "name": "battleOver",
      "msg": "Battle is over: trading closed by the clock"
    },
    {
      "code": 6028,
      "name": "tickExpired",
      "msg": "Signed tick expired: fetch a fresh tick and rebuild the trade"
    },
    {
      "code": 6029,
      "name": "invalidTickSignature",
      "msg": "Signed tick: missing or invalid keeper signature"
    },
    {
      "code": 6030,
      "name": "tickMarketMismatch",
      "msg": "Signed tick belongs to another market"
    },
    {
      "code": 6031,
      "name": "creatorNotVerified",
      "msg": "Creator is not verified: no owner set"
    },
    {
      "code": 6032,
      "name": "creatorNotExpired",
      "msg": "Creator balance has not expired yet"
    },
    {
      "code": 6033,
      "name": "creatorsAlreadyCredited",
      "msg": "Creator shares of this market were already credited"
    },
    {
      "code": 6034,
      "name": "marketNotClosable",
      "msg": "Market cannot be closed yet: open, positions unclaimed or creator shares not credited"
    }
  ],
  "types": [
    {
      "name": "claimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "payout",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "config",
      "docs": [
        "PDA [b\"config\"] — Autoritäten, Mint, Gebühren, Kurven-Defaults."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "pendingAdmin",
            "type": "pubkey"
          },
          {
            "name": "keeperAuthority",
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "treasuryUsdc",
            "type": "pubkey"
          },
          {
            "name": "protocolFeeShareBps",
            "type": "u16"
          },
          {
            "name": "feeBaseBps",
            "type": "u16"
          },
          {
            "name": "feeRampBps",
            "type": "u16"
          },
          {
            "name": "eMaxBps",
            "type": "u16"
          },
          {
            "name": "defaultCurveType",
            "type": "u8"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "creatorFeeShareBps",
            "type": "u16"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                62
              ]
            }
          }
        ]
      }
    },
    {
      "name": "configInitialized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "creator",
      "docs": [
        "PDA [b\"creator\", tiktok_user_id] — Gebührenbeteiligung eines Creators (PLAN §14). Adressiert über die TikTok-ID, damit",
        "das Guthaben ohne Wallet ansammelt; `owner` setzt die Bio-Verifikation. Das USDC liegt im eigenen Token-Konto",
        "[b\"creator_vault\", tiktok_user_id] mit dieser PDA als Authority."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "tiktokUserId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "accrued",
            "type": "u64"
          },
          {
            "name": "claimed",
            "type": "u64"
          },
          {
            "name": "swept",
            "type": "u64"
          },
          {
            "name": "lastAccrualTs",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                30
              ]
            }
          }
        ]
      }
    },
    {
      "name": "creatorClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creatorId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "creatorCredited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "creatorId",
            "type": "u64"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "creatorOwnerSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creatorId",
            "type": "u64"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "creatorSwept",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creatorId",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "lpDeposited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "depositor",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "navPerShareE6",
            "type": "u64"
          },
          {
            "name": "unlockTs",
            "type": "i64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "lpFeesClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "lpPosition",
      "docs": [
        "PDA [b\"lp_position\", owner]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "principalUsd",
            "type": "u64"
          },
          {
            "name": "feeCheckpoint",
            "type": "u128"
          },
          {
            "name": "feesClaimedUsd",
            "type": "u64"
          },
          {
            "name": "unlockTs",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                31
              ]
            }
          }
        ]
      }
    },
    {
      "name": "lpVault",
      "docs": [
        "PDA [b\"lp_vault\"] — der eine Vault für alle Märkte. Buchwerte statt Token-Balances."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "liquidityVault",
            "type": "pubkey"
          },
          {
            "name": "collateralVault",
            "type": "pubkey"
          },
          {
            "name": "feeVault",
            "type": "pubkey"
          },
          {
            "name": "ownedLiquidityUsd",
            "type": "u64"
          },
          {
            "name": "totalLockedUsd",
            "type": "u64"
          },
          {
            "name": "totalShares",
            "type": "u64"
          },
          {
            "name": "feePoolUsd",
            "type": "u64"
          },
          {
            "name": "accFeePerShare",
            "type": "u128"
          },
          {
            "name": "lockSeconds",
            "type": "u32"
          },
          {
            "name": "maxUtilizationOpenBps",
            "type": "u16"
          },
          {
            "name": "maxUtilizationWithdrawBps",
            "type": "u16"
          },
          {
            "name": "minDepositUsd",
            "type": "u64"
          },
          {
            "name": "cumFeesUsd",
            "type": "u64"
          },
          {
            "name": "cumHousePnl",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "openExposureUsd",
            "type": "u64"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "lpVaultInitialized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "lpVault",
            "type": "pubkey"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "lpVaultParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "lockSeconds",
            "type": "u32"
          },
          {
            "name": "maxUtilizationOpenBps",
            "type": "u16"
          },
          {
            "name": "maxUtilizationWithdrawBps",
            "type": "u16"
          },
          {
            "name": "minDepositUsd",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "lpWithdrawn",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "payout",
            "type": "u64"
          },
          {
            "name": "feesClaimed",
            "type": "u64"
          },
          {
            "name": "navPerShareE6",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "market",
      "docs": [
        "PDA [b\"market\", battle_id LE] — ein Markt je TikTok-Battle."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battleId",
            "type": "u64"
          },
          {
            "name": "creatorA",
            "type": "u64"
          },
          {
            "name": "creatorB",
            "type": "u64"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "curveType",
            "type": "u8"
          },
          {
            "name": "winner",
            "type": "u8"
          },
          {
            "name": "halted",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "l0",
            "type": "u64"
          },
          {
            "name": "l",
            "type": "u64"
          },
          {
            "name": "rA",
            "type": "u128"
          },
          {
            "name": "rB",
            "type": "u128"
          },
          {
            "name": "pModelBps",
            "type": "u16"
          },
          {
            "name": "pPoolBps",
            "type": "u16"
          },
          {
            "name": "tickId",
            "type": "u64"
          },
          {
            "name": "tauS",
            "type": "u32"
          },
          {
            "name": "durationS",
            "type": "u32"
          },
          {
            "name": "startMs",
            "type": "i64"
          },
          {
            "name": "endMs",
            "type": "i64"
          },
          {
            "name": "sharesOutA",
            "type": "u64"
          },
          {
            "name": "sharesOutB",
            "type": "u64"
          },
          {
            "name": "collateralIn",
            "type": "u64"
          },
          {
            "name": "costBasisTotal",
            "type": "u64"
          },
          {
            "name": "eMax",
            "type": "u64"
          },
          {
            "name": "housePaid",
            "type": "u64"
          },
          {
            "name": "scoreA",
            "type": "u64"
          },
          {
            "name": "scoreB",
            "type": "u64"
          },
          {
            "name": "openedTs",
            "type": "i64"
          },
          {
            "name": "finalizedTs",
            "type": "i64"
          },
          {
            "name": "housePnl",
            "type": "i64"
          },
          {
            "name": "voidReason",
            "type": "u8"
          },
          {
            "name": "creatorFeesA",
            "type": "u64"
          },
          {
            "name": "creatorFeesB",
            "type": "u64"
          },
          {
            "name": "creatorsCredited",
            "type": "bool"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                46
              ]
            }
          }
        ]
      }
    },
    {
      "name": "marketClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "battleId",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "marketOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "battleId",
            "type": "u64"
          },
          {
            "name": "creatorA",
            "type": "u64"
          },
          {
            "name": "creatorB",
            "type": "u64"
          },
          {
            "name": "p0Bps",
            "type": "u16"
          },
          {
            "name": "l0",
            "type": "u64"
          },
          {
            "name": "eMax",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "marketResolved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "winner",
            "type": "u8"
          },
          {
            "name": "scoreA",
            "type": "u64"
          },
          {
            "name": "scoreB",
            "type": "u64"
          },
          {
            "name": "obligation",
            "type": "u64"
          },
          {
            "name": "housePnl",
            "type": "i64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "marketVoided",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "reason",
            "type": "u8"
          },
          {
            "name": "refundTotal",
            "type": "u64"
          },
          {
            "name": "housePnl",
            "type": "i64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "openMarketParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battleId",
            "type": "u64"
          },
          {
            "name": "creatorA",
            "type": "u64"
          },
          {
            "name": "creatorB",
            "type": "u64"
          },
          {
            "name": "p0Bps",
            "type": "u16"
          },
          {
            "name": "l0",
            "type": "u64"
          },
          {
            "name": "durationS",
            "type": "u32"
          },
          {
            "name": "startMs",
            "type": "i64"
          },
          {
            "name": "tauS",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "position",
      "docs": [
        "PDA [b\"position\", market, owner]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "sharesA",
            "type": "u64"
          },
          {
            "name": "sharesB",
            "type": "u64"
          },
          {
            "name": "costBasisA",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "costBasisB",
            "type": "u64"
          },
          {
            "name": "rentPayer",
            "type": "pubkey"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                24
              ]
            }
          }
        ]
      }
    },
    {
      "name": "session",
      "docs": [
        "PDA [b\"session\", owner, session_key] — Browser-Key, der buy/sell ohne Popup signiert.",
        "Der Owner delegiert per SPL-approve sein tUSDC-Konto an diese PDA (Client-seitig im selben Tx)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "sessionKey",
            "type": "pubkey"
          },
          {
            "name": "expiresTs",
            "type": "i64"
          },
          {
            "name": "maxSpendUsd",
            "type": "u64"
          },
          {
            "name": "spentUsd",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "padding",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "sessionCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "sessionKey",
            "type": "pubkey"
          },
          {
            "name": "expiresTs",
            "type": "i64"
          },
          {
            "name": "maxSpendUsd",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "signedTick",
      "docs": [
        "Vom Keeper signierter Oracle-Tick, den der Nutzer mit buy_with_tick/sell_with_tick mitbringt (PLAN.md §13).",
        "Borsh-Bytes (46) sind Teil der signierten Nachricht; Reihenfolge und Typen sind Vertrag mit `signed-tick.ts`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "battleId",
            "type": "u64"
          },
          {
            "name": "tickId",
            "type": "u64"
          },
          {
            "name": "issuedTs",
            "docs": [
              "Unix-Sekunden, wann die Engine signiert hat (Frische-Fenster TICK_MAX_AGE_S)"
            ],
            "type": "i64"
          },
          {
            "name": "tauS",
            "type": "u32"
          },
          {
            "name": "scoreA",
            "type": "u64"
          },
          {
            "name": "scoreB",
            "type": "u64"
          },
          {
            "name": "pModelBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "tickPayload",
      "docs": [
        "Payload eines Oracle-Ticks, den der Keeper per `post_tick` postet (Übergangspfad, siehe SignedTick)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "scoreA",
            "type": "u64"
          },
          {
            "name": "scoreB",
            "type": "u64"
          },
          {
            "name": "tauS",
            "type": "u32"
          },
          {
            "name": "pModelBps",
            "type": "u16"
          },
          {
            "name": "tickId",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "tickPosted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "tickId",
            "type": "u64"
          },
          {
            "name": "tauS",
            "type": "u32"
          },
          {
            "name": "scoreA",
            "type": "u64"
          },
          {
            "name": "scoreB",
            "type": "u64"
          },
          {
            "name": "pModelBps",
            "type": "u16"
          },
          {
            "name": "pPoolBps",
            "type": "u16"
          },
          {
            "name": "l",
            "type": "u64"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "timestamp",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "traded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "market",
            "type": "pubkey"
          },
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": "u8"
          },
          {
            "name": "kind",
            "docs": [
              "0 = buy, 1 = sell"
            ],
            "type": "u8"
          },
          {
            "name": "shares",
            "type": "u64"
          },
          {
            "name": "gross",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "priceBps",
            "type": "u16"
          },
          {
            "name": "tickId",
            "type": "u64"
          },
          {
            "name": "timestamp",
            "type": "i64"
          },
          {
            "name": "creatorFee",
            "docs": [
              "Anteil der Gebühr für den Creator der gehandelten Seite (PLAN §14)"
            ],
            "type": "u64"
          }
        ]
      }
    }
  ]
};
