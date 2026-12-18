import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../interfaces/auth-user.interface';
import { CreateActivityDto } from '../dto/create-activity.dto';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { sendFCM } from '../../../fcm/fcm.service';

/**
 * Background worker to fetch FCM tokens and broadcast notification.
 * Optimized for high scale (500,000 - 1,000,000+ tokens) with:
 * - maxContentLength & maxBodyLength Infinity (allows 100MB+ response)
 * - Memory-safe token extraction and prompt garbage collection
 * - Concurrent FCM batch delivery (concurrency = 15)
 */
interface FcmTokenUser {
  access_noti?: string | null;
}

interface FcmTokenApiResponse {
  data?: FcmTokenUser[] | FcmTokenUser;
  totalPages?: number;
  access_noti?: string | null;
}

export async function broadcastActivityFCM(
  activityId: number,
  title: string,
  content: string,
) {
  try {
    console.log(
      `📡 [Activity #${activityId}] Fetching FCM tokens from ${process.env.EDLAPP_URL_API}/getfcmtoken...`,
    );
    const startTime = Date.now();

    const response = await axios.get<FcmTokenApiResponse | FcmTokenUser[]>(
      `${process.env.EDLAPP_URL_API}/getfcmtoken`,
      {
        headers: {
          'x-api-key': process.env.API_KEY,
        },
        timeout: 300000, // 5 minutes timeout for 1M+ records
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      },
    );

    const responseData = response.data;
    const apiUsers = Array.isArray(responseData)
      ? responseData
      : (responseData?.data ?? responseData);
    const tokenSet = new Set<string>();

    if (apiUsers) {
      if (Array.isArray(apiUsers)) {
        const len = apiUsers.length;
        for (let i = 0; i < len; i++) {
          const user = apiUsers[i];
          const token = user?.access_noti
            ? String(user.access_noti).trim()
            : '';
          if (
            token !== '' &&
            token.toLowerCase() !== 'demo' &&
            token.toLowerCase() !== 'null' &&
            token.toLowerCase() !== 'undefined'
          ) {
            tokenSet.add(token);
          }
        }
      } else {
        const token = apiUsers.access_noti
          ? String(apiUsers.access_noti).trim()
          : '';
        if (
          token !== '' &&
          token.toLowerCase() !== 'demo' &&
          token.toLowerCase() !== 'null' &&
          token.toLowerCase() !== 'undefined'
        ) {
          tokenSet.add(token);
        }
      }
    }

    // Support pagination if the API returns paginated data (e.g. totalPages > 1)
    if (
      !Array.isArray(responseData) &&
      responseData?.totalPages &&
      responseData.totalPages > 1
    ) {
      const totalPages = responseData.totalPages;
      for (let p = 2; p <= totalPages; p++) {
        try {
          const pageRes = await axios.get<FcmTokenApiResponse | FcmTokenUser[]>(
            `${process.env.EDLAPP_URL_API}/getfcmtoken?page=${p}&limit=50000`,
            {
              headers: {
                'x-api-key': process.env.API_KEY,
              },
              timeout: 120000,
              maxContentLength: Infinity,
              maxBodyLength: Infinity,
            },
          );
          const pageData = pageRes.data;
          const pageUsers = Array.isArray(pageData)
            ? pageData
            : (pageData?.data ?? pageData);
          if (Array.isArray(pageUsers)) {
            for (let i = 0; i < pageUsers.length; i++) {
              const token = pageUsers[i]?.access_noti
                ? String(pageUsers[i].access_noti).trim()
                : '';
              if (
                token !== '' &&
                token.toLowerCase() !== 'demo' &&
                token.toLowerCase() !== 'null' &&
                token.toLowerCase() !== 'undefined'
              ) {
                tokenSet.add(token);
              }
            }
          }
        } catch (pageErr) {
          console.error(
            `[Activity #${activityId}] Failed to fetch page ${p} of tokens:`,
            pageErr,
          );
        }
      }
    }

    // Free raw response memory immediately
    (response as { data: unknown }).data = null;

    const fcmTokens = Array.from(tokenSet);
    tokenSet.clear(); // Free Set memory immediately

    const elapsedFetch = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(
      `🎯 [Activity #${activityId}] Retrieved ${fcmTokens.length.toLocaleString()} valid tokens in ${elapsedFetch}s. Starting broadcast...`,
    );

    if (fcmTokens.length > 0) {
      await sendFCM(
        fcmTokens,
        `📢 ${title} ✨`,
        `📝 ${content}`,
        {
          activityId: String(activityId),
          type: 'activity',
        },
        { concurrency: 15 }, // 15 parallel workers for high throughput (approx. 50-60s for 1M tokens)
      );
    } else {
      console.log(
        `⚠️ [Activity #${activityId}] No valid FCM tokens found to notify.`,
      );
    }
  } catch (error) {
    console.error(
      `❌ [Activity #${activityId}] Failed to broadcast FCM notifications:`,
      error,
    );
  }
}

export async function createActivity(
  prisma: PrismaService,
  user: AuthUser,
  createActivityDto: CreateActivityDto,
  Docfilename: string,
) {
  try {
    const uniqueShareIds = [...new Set(createActivityDto.selectShareIds ?? [])];

    const result = await prisma.activity.create({
      data: {
        title: createActivityDto.title,
        content: createActivityDto.content,
        location: createActivityDto.location || null,
        startDate: createActivityDto.startDate
          ? new Date(createActivityDto.startDate)
          : null,
        endDate: createActivityDto.endDate
          ? new Date(createActivityDto.endDate)
          : null,
        actFile: Docfilename,
        facebookLink: createActivityDto.facebookLink || null,
        categoryActId: createActivityDto.categoryActId ?? null,
        createdById: user.id,
        ...(uniqueShareIds.length > 0
          ? {
              shareActivities: {
                create: uniqueShareIds.map((selectShareId) => ({
                  selectShareId,
                })),
              },
            }
          : {}),
      },
      include: {
        categoryAct: {
          select: {
            id: true,
            name: true,
            actived: true,
          },
        },
        shareActivities: {
          include: {
            selectShare: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    const shouldBroadcastFCM = result.shareActivities.some(
      (sa) => sa.selectShare.id === 1,
    );

    if (shouldBroadcastFCM) {
      // 🚀 Run FCM broadcast in the background to prevent HTTP timeout
      // and safely handle 500,000 - 1,000,000+ users without blocking the response.
      setImmediate(() => {
        broadcastActivityFCM(result.id, result.title, result.content).catch(
          (err) => {
            console.error('[Activity FCM] Unhandled background error:', err);
          },
        );
      });
    }

    return result;
  } catch (error) {
    if (Docfilename) {
      const filePath = path.resolve(
        process.env.UPLOAD_BASE_PATH || '',
        'activity',
        Docfilename,
      );

      try {
        await fs.promises.access(filePath, fs.constants.F_OK);
        await fs.promises.unlink(filePath);
      } catch (fsError) {
        console.error('Error deleting uploaded icon:', fsError);
      }
    }
    throw error;
  }
}
